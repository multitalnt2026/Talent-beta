-- Videos up to 60 seconds: raise the per-file limit of the "media" bucket from 25MB to 50MB
-- (the most the free Supabase plan allows). File types stay the same.
update storage.buckets set file_size_limit = 52428800 where id = 'media';
