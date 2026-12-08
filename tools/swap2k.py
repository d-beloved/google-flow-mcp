#!/usr/bin/env python3
"""Swap re-downloaded 2K files in: python3 swap2k.py <episode_dir>
Replaces X.jpg with the newest 2K X_<timestamp>.jpg; the old file goes to qa/rejected/."""
import sys,os,re,glob
from PIL import Image
ep=sys.argv[1]; rej='qa/rejected'; os.makedirs(rej,exist_ok=True); n=0
for f in sorted(glob.glob(f'{ep}/*_[0-9]*.jpg')):
    m=re.match(r'(.+)_(\d{10,})\.jpg$',os.path.basename(f))
    if not m: continue
    if max(Image.open(f).size)<2000: continue
    base=f'{ep}/{m.group(1)}.jpg'
    if os.path.exists(base): os.rename(base,f'{rej}/{os.path.basename(ep)}_{m.group(1)}_old_{m.group(2)}.jpg')
    os.rename(f,base); n+=1
print(ep,'swapped',n)
