#!/bin/bash
# Test files for media.cjs / media-ui.cjs, made with ffmpeg (nothing big is kept in the repository).
# Usage: bash media-files.sh <folder>
set -e
D=${1:-out/media}; mkdir -p "$D"; cd "$D"
F="ffmpeg -loglevel error -y"; V="-f lavfi -i testsrc2=size=720x1280:rate=30"; A="-f lavfi -i sine=frequency=440:sample_rate=48000"
$F $V $A -t 10 -c:v libx264 -pix_fmt yuv420p -b:v 2M -c:a aac -movflags +faststart ok.mp4
$F $V -t 10 -c:v libx264 -pix_fmt yuv420p -an -movflags +faststart noaudio.mp4
for s in 59 60 61; do $F $V $A -t $s -c:v libx264 -preset ultrafast -pix_fmt yuv420p -b:v 600k -c:a aac s$s.mp4; done
$F -f lavfi -i testsrc2=size=1920x1080:rate=30 $A -t 5 -c:v libx264 -pix_fmt yuv420p -c:a aac wide1080.mp4
$F -f lavfi -i testsrc2=size=720x1280:rate=60 $A -t 5 -c:v libx264 -pix_fmt yuv420p -c:a aac fps60.mp4
# what an iPhone sends: MOV, H.264 or HEVC 10-bit (HDR), high bit rate, sometimes a rotation flag
$F $V $A -t 5 -c:v libx264 -pix_fmt yuv420p -c:a aac -f mov iphone.mov
$F -f lavfi -i testsrc2=size=1920x1080:rate=30 $A -t 8 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -b:v 12M -c:a aac -f mov iphone-hd.mov
$F $V $A -t 5 -c:v libx265 -pix_fmt yuv420p10le -tag:v hvc1 -c:a aac -x265-params log-level=error hevc.mp4
$F -f lavfi -i testsrc2=size=1280x720:rate=30 $A -t 4 -c:v libx264 -pix_fmt yuv420p -c:a aac landscape.mp4
$F -display_rotation 90 -i landscape.mp4 -c copy rotated.mp4
$F $V $A -t 5 -c:v libvpx-vp9 -c:a aac vp9.mp4
$F $V $A -t 5 -c:v libx264 -pix_fmt yuv420p -c:a libmp3lame mp3audio.mp4
$F -f lavfi -i testsrc2=size=720x1280:rate=30 -f lavfi -i "anoisesrc=d=60" -t 60 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -b:v 4M -minrate 4M -maxrate 4M -bufsize 2M -c:a aac large.mp4
head -c 30000 ok.mp4 > corrupt.mp4
# a camera file with hidden data: GPS location, phone model, date (must not reach the server)
$F $V $A -t 4 -c:v libx264 -pix_fmt yuv420p -b:v 6M -c:a aac -metadata location="+32.3655+034.9180/" -metadata make=Apple -metadata model="iPhone 15 Pro" -metadata creation_time=2026-12-01T10:00:00Z -f mov gps.mov
$F -f lavfi -i testsrc2=size=720x1280 -frames:v 1 -q:v 3 cover.jpg
cp cover.jpg fake.mp4
$F -f lavfi -i testsrc2=size=2400x1600 -frames:v 1 -q:v 3 big.jpg
$F -f lavfi -i testsrc2=size=1200x900 -frames:v 1 -q:v 3 photo.jpg
$F -f lavfi -i testsrc2=size=1200x900 -frames:v 1 photo.png
cp photo.png photo-png.jpg
$F -f lavfi -i "nullsrc=s=1600x1600,geq=random(1)*255:128:128" -frames:v 1 -q:v 1 heavy.jpg; head -c 400000 /dev/zero >> heavy.jpg
echo "hello" > text.jpg
ls -la
