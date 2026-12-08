#!/usr/bin/env python3
"""Contact sheet: python3 sheet.py out.jpg img1 img2 ..."""
import sys
from PIL import Image, ImageDraw
out=sys.argv[1]; files=sys.argv[2:]
W=400; cols=5; tiles=[]
for f in files:
    im=Image.open(f); im.thumbnail((W,W)); tiles.append((f.split('/')[-1].rsplit('.',1)[0],im))
rows=(len(tiles)+cols-1)//cols; H=max(t[1].height for t in tiles)+16
sheet=Image.new('RGB',(cols*W,rows*H),'white'); d=ImageDraw.Draw(sheet)
for k,(n,im) in enumerate(tiles):
    x,y=(k%cols)*W,(k//cols)*H; sheet.paste(im,(x,y+16)); d.text((x+4,y+2),n,fill='black')
sheet.save(out,quality=82)
