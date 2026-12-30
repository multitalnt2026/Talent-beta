#!/usr/bin/env python3
"""Talent backups outside Supabase (docs/restore.md).

  backup.py db       daily encrypted database backup (roles, schema, data incl. sign-in users, storage rules)
  backup.py media    incremental encrypted backup of the media and chat buckets (not incoming)
  backup.py verify   checks every backed-up file is whole (sha256 of what is stored), no key needed
  backup.py check    fails if the last database or file backup is older than 26 hours (the "didn't run" alert)
  backup.py restore  restores the newest (or a named) backup into a SEPARATE database + storage, never production

Everything leaves this machine encrypted with age to a public key (AGE_RECIPIENT). The matching private key
stays with the owner and is only needed for restore. No user data is printed: logs show counts and sizes only.

Settings come from the environment (secrets of the private backup repository):
  DB_URL                      production database (session pooler URL)          db
  AGE_RECIPIENT               the public key, age1...                           db, media
  DEST_ENDPOINT DEST_BUCKET DEST_KEY_ID DEST_SECRET   where backups go (R2)     all
  SRC_S3_ENDPOINT SRC_S3_KEY_ID SRC_S3_SECRET [SRC_S3_REGION]   Supabase storage (S3)   media
  AGE_IDENTITY_FILE  TARGET_DB_URL  TARGET_S3_ENDPOINT TARGET_S3_KEY_ID TARGET_S3_SECRET [TARGET_S3_REGION]
  [TARGET_API_URL TARGET_SERVICE_KEY]           restore (+ its checks)
  PROD_REF                    production project ref: restore refuses any target that contains it
"""
import datetime as dt
import gzip
import hashlib
import io
import mimetypes
import json
import os
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request

import boto3
from botocore.config import Config

BUCKETS = ['media', 'chat']          # incoming is temporary and never backed up
DAILY_KEEP, WEEKLY_KEEP = 7, 4
GONE_DAYS = 30                       # files deleted or expired in the app stay this long in the backup
STALE_HOURS = 26


def env(name, default=None, required=True):
    v = os.environ.get(name, default)
    if required and not v:
        sys.exit(f'missing setting {name}')
    return v


def now():
    return dt.datetime.now(dt.timezone.utc)


def log(*a):
    print(now().strftime('%H:%M:%S'), *a, flush=True)


def s3(prefix):
    return boto3.client('s3', endpoint_url=env(f'{prefix}_ENDPOINT'), aws_access_key_id=env(f'{prefix}_KEY_ID'),
                        aws_secret_access_key=env(f'{prefix}_SECRET'), region_name=os.environ.get(f'{prefix}_REGION', 'auto'),
                        config=Config(s3={'addressing_style': 'path'}, retries={'max_attempts': 5, 'mode': 'standard'}))


def dest():
    return s3('DEST'), env('DEST_BUCKET')


def run(cmd, **kw):
    r = subprocess.run(cmd, capture_output=True, **kw)
    if r.returncode:
        # stderr of pg tools can hold SQL, never data rows; keep it short
        sys.exit(f'{cmd[0]} failed: {r.stderr.decode(errors="replace")[-600:]}')
    return r.stdout


def sha(b):
    return hashlib.sha256(b).hexdigest()


def encrypt(data):
    return run(['age', '-r', env('AGE_RECIPIENT')], input=data)


def decrypt(data):
    return run(['age', '-d', '-i', env('AGE_IDENTITY_FILE')], input=data)


def decrypt_ok(data):
    r = subprocess.run(['age', '-d', '-i', env('AGE_IDENTITY_FILE')], input=data, capture_output=True)
    return r.stdout if r.returncode == 0 else None


def put_checked(c, bucket, key, body, meta=None):
    """upload, then read it back and compare: a backup that can't be read back is a failed backup"""
    c.put_object(Bucket=bucket, Key=key, Body=body, Metadata=meta or {})
    back = c.get_object(Bucket=bucket, Key=key)['Body'].read()
    if sha(back) != sha(body):
        raise RuntimeError(f'read-back mismatch for {key}')


def get_json(c, bucket, key, default):
    try:
        return json.loads(c.get_object(Bucket=bucket, Key=key)['Body'].read())
    except c.exceptions.NoSuchKey:
        return default
    except Exception as e:  # a missing key on some S3 services comes as a generic 404
        if '404' in str(e) or 'NoSuchKey' in str(e):
            return default
        raise


def psql(url, sql):
    return run(['psql', url, '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql]).decode()


# ── database ────────────────────────────────────────────────────────────────────────────────────────────
COUNT_SQL = """
select json_build_object(
  'tables', (select json_object_agg(t, n) from (
     select format('%I.%I', schemaname, relname) t, (xpath('/row/c/text()', query_to_xml(format('select count(*) c from %I.%I', schemaname, relname), false, true, '')))[1]::text::bigint n
     from pg_stat_user_tables where schemaname in ('public','auth','storage') order by 1) x),
  'policies', (select count(*) from pg_policies where schemaname in ('public','storage')),
  'functions', (select count(*) from pg_proc where pronamespace = 'public'::regnamespace),
  'triggers', (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
               where c.relnamespace in ('public'::regnamespace, 'auth'::regnamespace, 'storage'::regnamespace) and not t.tgisinternal),
  'buckets', (select json_object_agg(id, (select count(*) from storage.objects o where o.bucket_id = b.id)) from storage.buckets b),
  -- every right on our tables, views and functions: the copy must have exactly the same
  'rights', (select md5(string_agg(x, ',' order by x)) from (
     select c.relname || ':' || coalesce(c.relacl::text, '') x from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v','m','S')
     union all select p.oid::regprocedure::text || ':' || coalesce(p.proacl::text, '') from pg_proc p where p.pronamespace = 'public'::regnamespace) r))
"""

# what the standard dump leaves out: our rules on the storage files and our triggers on the sign-in tables
EXTRAS_SQL = """
select string_agg(s, E'\\n' order by s) from (
  select format('DROP POLICY IF EXISTS %I ON storage.objects; CREATE POLICY %I ON storage.objects AS %s FOR %s TO %s%s%s;',
           policyname, policyname, permissive, cmd, array_to_string(roles, ', '),
           coalesce(' USING (' || qual || ')', ''), coalesce(' WITH CHECK (' || with_check || ')', '')) s
    from pg_policies where schemaname = 'storage' and tablename = 'objects'
  union all
  select format('DROP TRIGGER IF EXISTS %I ON %s; %s;', t.tgname, t.tgrelid::regclass, pg_get_triggerdef(t.oid))
    from pg_trigger t join pg_class c on c.oid = t.tgrelid
   where c.relnamespace in ('auth'::regnamespace, 'storage'::regnamespace)
     and not t.tgisinternal
     and pg_get_triggerdef(t.oid) like '%public.%') x
"""


def dump(url, out):
    cli = os.environ.get('SUPABASE_CLI', 'supabase').split()
    for name, extra in (('roles', ['--role-only']), ('schema', ['--schema', 'public']), ('data', ['--use-copy', '--data-only'])):
        run(cli + ['db', 'dump', '--db-url', url, '-f', os.path.join(out, f'{name}.sql')] + extra)
    with open(os.path.join(out, 'extras.sql'), 'w') as f:
        f.write(psql(url, EXTRAS_SQL) + '\n')


def cmd_db():
    url = env('DB_URL')
    c, b = dest()
    t0 = time.time()
    with tempfile.TemporaryDirectory() as d:
        dump(url, d)
        counts = json.loads(psql(url, COUNT_SQL))
        with open(os.path.join(d, 'counts.json'), 'w') as f:
            json.dump(counts, f)
        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode='w:gz') as tar:
            for n in ('roles.sql', 'schema.sql', 'extras.sql', 'data.sql', 'counts.json'):
                tar.add(os.path.join(d, n), arcname=n)
    blob = encrypt(buf.getvalue())
    stamp = now().strftime('%Y-%m-%dT%H%M%SZ')
    key = f'db/daily/{stamp}.tar.gz.age'
    put_checked(c, b, key, blob, {'sha256': sha(blob)})
    # counts only, no personal data: lets a restore be checked without decrypting first
    put_checked(c, b, f'db/daily/{stamp}.counts.json', json.dumps(counts).encode())

    # deleted accounts: ids only, kept forever, so a restore can delete them again (they never come back)
    gone = psql(url, "select coalesce(string_agg(user_id::text, ',' order by user_id), '') from public.deletion_requests where status = 'done'").strip()
    tomb = set(get_json(c, b, 'tombstones.json', []))
    tomb |= {x for x in gone.split(',') if x}
    put_checked(c, b, 'tombstones.json', json.dumps(sorted(tomb)).encode())

    weekly = [o['Key'] for o in list_keys(c, b, 'db/weekly/') if o['Key'].endswith('.age')]
    last_week = max(weekly) if weekly else ''
    if not last_week or last_week.split('/')[-1][:10] <= (now() - dt.timedelta(days=7)).strftime('%Y-%m-%d'):
        c.copy_object(Bucket=b, Key=key.replace('/daily/', '/weekly/'), CopySource={'Bucket': b, 'Key': key})
        c.copy_object(Bucket=b, Key=key.replace('/daily/', '/weekly/').replace('.tar.gz.age', '.counts.json'),
                      CopySource={'Bucket': b, 'Key': f'db/daily/{stamp}.counts.json'})
    prune(c, b)
    st = {'ok': True, 'at': now().isoformat(), 'key': key, 'bytes': len(blob), 'seconds': round(time.time() - t0, 1),
          'users': counts['tables'].get('auth.users'), 'tombstones': len(tomb)}
    put_checked(c, b, 'status/db.json', json.dumps(st).encode())
    log('database backup ok', key, f'{len(blob) / 1048576:.1f}MB', f'{st["seconds"]}s')


def list_keys(c, b, prefix):
    out, tok = [], None
    while True:
        kw = {'Bucket': b, 'Prefix': prefix, **({'ContinuationToken': tok} if tok else {})}
        r = c.list_objects_v2(**kw)
        out += r.get('Contents', [])
        if not r.get('IsTruncated'):
            return out
        tok = r['NextContinuationToken']


def prune(c, b):
    for kind, keep in (('daily', DAILY_KEEP), ('weekly', WEEKLY_KEEP)):
        stamps = sorted({o['Key'].split('/')[-1].split('.')[0] for o in list_keys(c, b, f'db/{kind}/')}, reverse=True)
        for old in stamps[keep:]:
            for ext in ('.tar.gz.age', '.counts.json'):
                c.delete_object(Bucket=b, Key=f'db/{kind}/{old}{ext}')
            log('pruned', kind, old)


# ── files ───────────────────────────────────────────────────────────────────────────────────────────────
def cmd_media():
    src = s3('SRC_S3')
    c, b = dest()
    man = get_json(c, b, 'media/manifest.json', {})
    seen, failed, new = set(), 0, 0
    t0 = time.time()
    for bucket in BUCKETS:
        for o in list_keys(src, bucket, ''):
            k = f'{bucket}/{o["Key"]}'
            seen.add(k)
            m = man.get(k)
            if m and m['etag'] == o['ETag'] and m['size'] == o['Size'] and not m.get('gone_at'):
                continue
            try:
                got = src.get_object(Bucket=bucket, Key=o['Key'])
                data = got['Body'].read()
                if len(data) != o['Size']:
                    raise RuntimeError('short read')
                enc = encrypt(data)
                put_checked(c, b, f'files/{k}.age', enc)
                man[k] = {'etag': o['ETag'], 'size': o['Size'], 'sha256': sha(data), 'enc_sha256': sha(enc),
                          'enc_size': len(enc), 'type': got.get('ContentType'), 'at': now().isoformat()}
                new += 1
            except Exception as e:
                failed += 1
                log('file failed:', k.split('/')[0], type(e).__name__)
    gone_now, purged = 0, 0
    for k, m in list(man.items()):
        if k not in seen and not m.get('gone_at'):
            m['gone_at'] = now().isoformat()
            gone_now += 1
        elif k in seen and m.get('gone_at'):
            m.pop('gone_at')
        if m.get('gone_at') and dt.datetime.fromisoformat(m['gone_at']) < now() - dt.timedelta(days=GONE_DAYS):
            c.delete_object(Bucket=b, Key=f'files/{k}.age')
            del man[k]
            purged += 1
    put_checked(c, b, 'media/manifest.json', json.dumps(man, sort_keys=True).encode())
    st = {'ok': failed == 0, 'at': now().isoformat(), 'files': len(man), 'new': new, 'failed': failed, 'gone': gone_now,
          'purged': purged, 'bytes': sum(m['size'] for m in man.values()), 'seconds': round(time.time() - t0, 1)}
    put_checked(c, b, 'status/media.json', json.dumps(st).encode())
    log('file backup', 'ok' if not failed else 'FAILED', {k: st[k] for k in ('files', 'new', 'failed', 'gone', 'purged')})
    if failed:
        sys.exit(1)


def cmd_verify():
    c, b = dest()
    man = get_json(c, b, 'media/manifest.json', {})
    bad, repair = 0, []
    for k, m in man.items():
        try:
            enc = c.get_object(Bucket=b, Key=f'files/{k}.age')['Body'].read()
            ok = sha(enc) == m['enc_sha256']
        except Exception:
            ok = False
        if not ok:
            bad += 1
            log('damaged or missing:', k.split('/')[0], 'file', '(will be backed up again)' if not m.get('gone_at') else '(already gone in the app)')
            if not m.get('gone_at'):
                repair.append(k)
    st = get_json(c, b, 'status/db.json', None)
    if st:
        blob = c.get_object(Bucket=b, Key=st['key'])
        if sha(blob['Body'].read()) != blob['Metadata'].get('sha256'):
            bad += 1
            log('damaged: newest database backup')
    if repair:
        for k in repair:
            del man[k]
        put_checked(c, b, 'media/manifest.json', json.dumps(man, sort_keys=True).encode())
    log('verify', 'ok' if not bad else 'FAILED', f'{len(man) + len(repair)} files, {bad} bad')
    if bad:
        sys.exit(1)


def cmd_check():
    c, b = dest()
    late = []
    for what in ('db', 'media'):
        st = get_json(c, b, f'status/{what}.json', None)
        if not st or not st.get('ok') or dt.datetime.fromisoformat(st['at']) < now() - dt.timedelta(hours=STALE_HOURS):
            late.append(what)
    if late:
        sys.exit(f'backup missing, failed or older than {STALE_HOURS}h: {", ".join(late)}')
    log('backups are fresh')


# ── restore (separate environment only) ─────────────────────────────────────────────────────────────────
def cmd_restore(name=None):
    target = env('TARGET_DB_URL')
    prod = env('PROD_REF')
    for v in (target, os.environ.get('TARGET_S3_ENDPOINT', ''), os.environ.get('TARGET_API_URL', '')):
        if prod in v:
            sys.exit('refusing: the target is the production project')
    if psql(target, "select to_regclass('public.profiles') is not null").strip() == 't':
        sys.exit('refusing: the target database is not empty (restore goes into a fresh project only)')
    c, b = dest()
    t0 = time.time()
    if not name:
        name = max(o['Key'] for o in list_keys(c, b, 'db/daily/') if o['Key'].endswith('.age'))
    blob = c.get_object(Bucket=b, Key=name)
    raw = blob['Body'].read()
    if blob['Metadata'].get('sha256') and sha(raw) != blob['Metadata']['sha256']:
        sys.exit('the backup file is damaged')
    with tempfile.TemporaryDirectory() as d:
        with tarfile.open(fileobj=io.BytesIO(decrypt(raw)), mode='r:gz') as tar:
            tar.extractall(d, filter='data')
        counts = json.load(open(os.path.join(d, 'counts.json')))
        p = lambda n: os.path.join(d, n)
        run(['psql', target, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '--single-transaction',
             '-f', p('roles.sql'),
             # a new project gives anon/authenticated/service_role rights on every new object; the backup lists
             # the exact rights, so start from none (otherwise closed tables would be open in the copy)
             '-c', 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated, service_role',
             '-c', 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role',
             '-c', 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated, service_role',
             '-f', p('schema.sql'),
             '-c', 'SET session_replication_role = replica', '-f', p('data.sql'), '-f', p('extras.sql')])
    t_db = time.time() - t0
    tomb = get_json(c, b, 'tombstones.json', [])
    # accounts deleted after this backup stay deleted; nothing can send mail or push from this copy
    # the same as a real deletion (account-delete): account_purge, then the sign-in account is closed (soft delete)
    gone = 0
    if tomb:
        ids = ','.join(f"'{x}'" for x in tomb)
        gone = int(psql(target, f"""
          with t as (select id from auth.users where id in ({ids}) and (deleted_at is null or email is not null or phone is not null)),
               p as (select public.account_purge(id) from t),
               s as (delete from auth.sessions where user_id in (select id from t)),
               i as (delete from auth.identities where user_id in (select id from t)),
               f as (delete from auth.mfa_factors where user_id in (select id from t)),
               u as (update auth.users set deleted_at = coalesce(deleted_at, now()), email = null, phone = null,
                       encrypted_password = '', raw_user_meta_data = '{{}}'::jsonb where id in (select id from t) returning 1)
          select (select count(*) from p) + 0 * (select count(*) from u)""").strip() or 0)
    psql(target, 'truncate public.push_subscriptions')
    # files
    man = get_json(c, b, 'media/manifest.json', {})
    tgt = s3('TARGET_S3')
    files = bad = skipped = 0
    for k, m in man.items():
        bucket, path = k.split('/', 1)
        if m.get('gone_at') or path.split('/')[0] in tomb:
            skipped += 1
            continue
        try:
            data = decrypt_ok(c.get_object(Bucket=b, Key=f'files/{k}.age')['Body'].read())
        except Exception:
            data = None
        if data is None or sha(data) != m['sha256']:
            bad += 1
            continue
        kind = m.get('type') or mimetypes.guess_type(path)[0] or 'application/octet-stream'
        tgt.put_object(Bucket=bucket, Key=path, Body=data, ContentType=kind)
        files += 1
    took = time.time() - t0
    after = json.loads(psql(target, COUNT_SQL))
    diff = {t: (n, after['tables'].get(t)) for t, n in counts['tables'].items() if after['tables'].get(t) != n}
    # deleted users explain a lower number in auth tables only
    report = {'backup': name, 'seconds_db': round(t_db, 1), 'seconds_total': round(took, 1), 'files': files,
              'files_bad': bad, 'files_skipped': skipped, 'deleted_again': gone, 'diff': diff,
              'policies': (counts['policies'], after['policies']), 'functions': (counts['functions'], after['functions']),
              'rights_identical': counts.get('rights') == after.get('rights')}
    if os.environ.get('TARGET_API_URL'):
        report['checks'] = restore_checks(target, man, tomb)
    print(json.dumps(report, indent=1))
    failed = [k for k, v in report.get('checks', {}).items() if v is not True] + ([] if report['rights_identical'] else ['rights'])
    if bad or failed:
        sys.exit(f'restore checks failed: {failed or "file sha256"}')


def http(url, data=None, headers=None, method=None):
    req = urllib.request.Request(url, data=json.dumps(data).encode() if data is not None else None, method=method,
                                 headers={'Content-Type': 'application/json', **(headers or {})})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def restore_checks(target, man, tomb):
    api, anon, svc = env('TARGET_API_URL').rstrip('/'), env('TARGET_ANON_KEY'), env('TARGET_SERVICE_KEY')
    out = {}
    # sign-in: a restored account (not deleted) gets a known password in this copy only, then signs in with its phone
    row = psql(target, "select id, phone from auth.users where deleted_at is null and phone is not null and phone <> '' "
                       "and exists (select 1 from public.profiles p where p.id = auth.users.id) order by created_at limit 1").strip()
    try:
        uid, phone = row.split('|')
        psql(target, f"update auth.users set encrypted_password = extensions.crypt('Restore-check-2468', extensions.gen_salt('bf')) where id = '{uid}'")
        tok = json.loads(http(f'{api}/auth/v1/token?grant_type=password', {'phone': phone, 'password': 'Restore-check-2468'}, {'apikey': anon}))
        out['sign_in'] = tok.get('user', {}).get('id') == uid
        # permissions: the user sees their own private row only, and none of the server-only tables
        auth = {'apikey': anon, 'Authorization': f'Bearer {tok["access_token"]}'}
        mine = json.loads(http(f'{api}/rest/v1/user_birthdates?select=user_id', headers=auth))
        out['rls_own_rows_only'] = all(r['user_id'] == uid for r in mine)
        try:
            http(f'{api}/rest/v1/deletion_requests?select=id', headers=auth)
            out['server_tables_closed'] = False
        except urllib.error.HTTPError as e:
            out['server_tables_closed'] = e.code in (401, 403, 404)
    except Exception as e:
        out['sign_in'] = f'error {type(e).__name__}'
    # a public photo or video and a private chat photo come back byte for byte
    def pick(bucket):
        return next(((k, m) for k, m in man.items() if k.startswith(bucket + '/') and not m.get('gone_at')
                     and k.split('/')[1] not in tomb), None)
    got = pick('media')
    if got:
        k, m = got
        out['media_file'] = sha(http(f'{api}/storage/v1/object/public/{k}')) == m['sha256']
    got = pick('chat')
    if got:
        k, m = got
        signed = json.loads(http(f'{api}/storage/v1/object/sign/{k}', {'expiresIn': 60}, {'apikey': svc, 'Authorization': f'Bearer {svc}'}))
        out['chat_file'] = sha(http(api + '/storage/v1' + signed['signedURL'])) == m['sha256']
    # nothing was sent from the copy: the local mail catcher is empty
    if os.environ.get('TARGET_MAIL_URL'):
        out['no_mail_sent'] = json.loads(http(env('TARGET_MAIL_URL').rstrip('/') + '/api/v1/messages')).get('total', 1) == 0
    out['no_push_subscriptions'] = psql(target, 'select count(*) from public.push_subscriptions').strip() == '0'
    return out


if __name__ == '__main__':
    what = sys.argv[1] if len(sys.argv) > 1 else ''
    fn = {'db': cmd_db, 'media': cmd_media, 'verify': cmd_verify, 'check': cmd_check}.get(what)
    if what == 'restore':
        cmd_restore(sys.argv[2] if len(sys.argv) > 2 else None)
    elif fn:
        fn()
    else:
        sys.exit(__doc__)
