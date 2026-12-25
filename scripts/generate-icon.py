"""Reproduce the approved PST Pulse vector design as a multi-resolution Windows ICO."""
from PIL import Image, ImageDraw
from pathlib import Path
root=Path(__file__).resolve().parents[1]; n=512; scale=n/128
im=Image.new("RGBA",(n,n))
mask=Image.new("L",(n,n)); md=ImageDraw.Draw(mask)
md.rounded_rectangle(tuple(int(v*scale) for v in (2,2,126,126)),radius=int(28*scale),fill=255)
bg=Image.new("RGBA",(n,n))
a=(23,44,73); b=(7,18,33)
px=bg.load()
for y in range(n):
 for x in range(n):
  t=(x+y)/(2*(n-1)); px[x,y]=tuple(round(a[i]*(1-t)+b[i]*t) for i in range(3))+(255,)
im.paste(bg,(0,0),mask)
d=ImageDraw.Draw(im)
for x,y,w,h in [(25,76,14,26),(48,64,14,38),(71,75,14,27),(94,49,14,53)]:
 d.rounded_rectangle(tuple(round(v*scale) for v in (x,y,x+w,y+h)),radius=int(4*scale),fill="#ffffff")
points=[(20,53),(39,53),(52,28),(70,58),(85,36),(108,36)]
pts=[(round(x*scale),round(y*scale)) for x,y in points]; r=3*scale
d.line(pts,fill="#34e6ae",width=round(6*scale),joint="curve")
for x,y in pts:d.ellipse((round(x-r),round(y-r),round(x+r),round(y+r)),fill="#34e6ae")
im.save(root/"desktop-installer/pst-pulse.ico",sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
