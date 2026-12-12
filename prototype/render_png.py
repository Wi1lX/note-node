# -*- coding: utf-8 -*-
"""把 demo 场景按真实坐标渲染成 PNG（无浏览器预览用）"""
from PIL import Image, ImageDraw, ImageFont
import math, os, json

W, H = 1600, 1180
HERE = os.path.dirname(os.path.abspath(__file__))
FONT   = r"C:\Windows\Fonts\msyh.ttc"
FONT_B = r"C:\Windows\Fonts\msyhbd.ttc"

def font(size, bold=False):
    try: return ImageFont.truetype(FONT_B if bold else FONT, size)
    except Exception: return ImageFont.truetype("arial.ttf", size)

COLORS = {"paper":(32,36,47),"blue":(36,58,94),"green":(31,74,61),
          "amber":(90,68,32),"rose":(84,48,58),"violet":(58,49,88)}
TICK = chr(96)

nodes, edges, seq = [], [], [0]
def add(**p):
    seq[0]+=1
    n = dict(id="n%d"%seq[0], type="text", x=0, y=0, w=240, h=120, text="", img=None,
             imgH=None, imgCap=None, md="", color=None, z=seq[0])
    n.update(p); nodes.append(n); return n

i1 = add(type="image", x=80,  y=120, w=300, h=210, text="露营清单 · 参考图", img=("#224a6b","#58c7f0"))
i2 = add(type="image", x=420, y=120, w=300, h=210, text="装备对照 · 参考图", img=("#3b2a5e","#b48cf2"))
t1 = add(type="text",  x=80,  y=20,  w=300, h=64,  text="周末露营 · 计划", color="violet")
t2 = add(type="text",  x=760, y=96,  w=240, h=110, text="帐篷 ×1\n气罐 ×2\n折叠椅 ×2", color="blue")
t3 = add(type="text",  x=760, y=230, w=240, h=100, text="周五晚出发\n周六早上去山脊", color="green")
note = add(type="text", x=420, y=380, w=600, h=96, text="这个区域可以当作「拼图板」：图上并排、说明在右、便签在下，全部自己摆。", color="amber")
doc = add(type="content", x=80, y=510, w=440, h=360, img=("#1d3a5c","#3f7bb5"), imgH=120,
          imgCap="参考图 · 按卡片宽度自适应",
          md="\n".join(["# 露营计划","","- 帐篷 ×1","- **气罐** ×2","- 折叠椅 ×2","",TICK*3+"bash","pnpm install",TICK*3,"","正文可以混排行内代码与列表。"]))
g = add(type="group", x=742, y=78, w=276, h=288, text="行程组", z=0)
edges = [(t1,i1),(t1,i2),(t1,t2),(t2,note)]

pad = 60
minx=min(n["x"] for n in nodes)-pad; miny=min(n["y"] for n in nodes)-pad
maxx=max(n["x"]+n["w"] for n in nodes)+pad; maxy=max(n["y"]+n["h"] for n in nodes)+pad
k = min((W-pad*2)/(maxx-minx),(H-pad*2)/(maxy-miny),1.2)
tx=(W-(maxx-minx)*k)/2-minx*k; ty=(H-(maxy-miny)*k)/2-miny*k
X=lambda v:v*k+tx; Y=lambda v:v*k+ty; S=lambda v:int(round(v*k))

img=Image.new("RGB",(W,H),(18,20,26)); d=ImageDraw.Draw(img,"RGBA")

for gx in range(0,W,26):
    for gy in range(0,H,26):
        d.ellipse([gx,gy,gx+1,gy+1],fill=(42,48,64,150))

def text(x,y,s,size,fill,bold=False,anchor=None):
    d.text((x,y),s,font=font(size,bold),fill=fill,anchor=anchor)

# 分组底框
for n in nodes:
    if n["type"]!="group": continue
    box=[X(n["x"]),Y(n["y"]),X(n["x"]+n["w"]),Y(n["y"]+n["h"])]
    d.rounded_rectangle(box,radius=S(16),fill=(26,31,43,120),outline=(95,111,150,255),width=2)

# 连线
for a,b in edges:
    if b["x"] >= a["x"]+a["w"]:
        p0=(a["x"]+a["w"], a["y"]+a["h"]/2); p3=(b["x"], b["y"]+b["h"]/2); horiz=True
    else:
        p0=(a["x"]+a["w"]/2, a["y"]+a["h"]); p3=(b["x"]+b["w"]/2, b["y"]); horiz=False
    c1=(p0[0]+(p3[0]-p0[0])*.45, p0[1]) if horiz else (p0[0], p0[1]+(p3[1]-p0[1])*.5)
    c2=(p0[0]+(p3[0]-p0[0])*.55, p3[1]) if horiz else (p3[0], p0[1]+(p3[1]-p0[1])*.5)
    pts=[]
    for i in range(41):
        t=i/40
        px=(1-t)**3*p0[0]+3*(1-t)**2*t*c1[0]+3*(1-t)*t*t*c2[0]+t**3*p3[0]
        py=(1-t)**3*p0[1]+3*(1-t)**2*t*c1[1]+3*(1-t)*t*t*c2[1]+t**3*p3[1]
        pts.append((X(px),Y(py)))
    d.line(pts,fill=(72,83,110,255),width=2)

for n in sorted(nodes,key=lambda z:z["z"]):
    if n["type"]=="group": continue
    box=[X(n["x"]),Y(n["y"]),X(n["x"]+n["w"]),Y(n["y"]+n["h"])]
    d.rounded_rectangle([box[0]+2,box[1]+6,box[2]+2,box[3]+8],radius=S(14),fill=(0,0,0,90))

    if n["type"]=="content":
        d.rounded_rectangle(box,radius=S(14),fill=(30,35,45,255),outline=(57,65,90,255))
        text(box[0]+S(14),box[1]+S(9),"图文",max(10,S(11)),(124,156,255),bold=True)
        text(box[2]-S(84),box[1]+S(9),"OK %d 字"%len(n["md"].replace("\n","")),max(9,S(10)),(111,122,147))
        y = box[1]+S(28)
        if n["img"]:
            ih=S(n["imgH"] or 120)
            a,b=[tuple(int(h[i:i+2],16) for i in (1,3,5)) for h in n["img"]]
            for yy in range(int(y),int(y+ih)):
                t=(yy-y)/max(1,ih)
                d.line([(box[0]+2,yy),(box[2]-2,yy)],fill=tuple(int(a[i]+(b[i]-a[i])*t) for i in range(3)))
            d.ellipse([box[2]-S(100),y-S(40),box[2]+S(30),y+S(100)],fill=(255,255,255,16))
            text(box[0]+S(14),y+S(10),"参考图",max(13,S(16)),(255,255,255),bold=True)
            if n["imgCap"]:
                d.rectangle([box[0]+2,y+ih-S(26),box[2]-2,y+ih],fill=(8,10,14,175))
                text(box[0]+S(12),y+ih-S(20),n["imgCap"],max(9,S(11)),(225,232,246))
            y += ih + S(8)
        lines = n["md"].split("\n")
        in_code = False
        for i,line in enumerate(lines):
            if not line.strip(): y += S(6); continue
            if line.startswith(TICK*3):
                in_code = not in_code
                if in_code:
                    d.rounded_rectangle([box[0]+S(12),y-S(2),box[2]-S(12),y+S(24)],radius=S(6),fill=(15,19,27,255),outline=(42,50,66,255))
                else:
                    y += S(4)
                continue
            if in_code:
                text(box[0]+S(20),y+S(1),line,max(10,S(12)),(159,208,255))
                y += S(22); continue
            if line.startswith("# "):
                text(box[0]+S(14),y,line[2:],max(14,S(18)),(242,246,255),bold=True); y += S(26)
            elif line.startswith("- "):
                d.ellipse([box[0]+S(17),y+S(7),box[0]+S(20),y+S(10)],fill=(140,154,180))
                text(box[0]+S(27),y,line[2:].replace("**",""),max(11,S(13.5)),(224,230,242)); y += S(21)
            else:
                text(box[0]+S(14),y,line.replace("**",""),max(11,S(13.5)),(224,230,242)); y += S(21)
        continue

    bg=COLORS.get(n["color"],COLORS["paper"])
    d.rounded_rectangle(box,radius=S(14),fill=bg+(255,),outline=(57,65,90,255),width=1)
    if n["type"]=="image":
        a,b=[tuple(int(h[i:i+2],16) for i in (1,3,5)) for h in n["img"]]
        for yy in range(int(box[1])+2,int(box[3])-1):
            t=(yy-box[1])/max(1,(box[3]-box[1]))
            d.line([(box[0]+2,yy),(box[2]-2,yy)],fill=tuple(int(a[i]+(b[i]-a[i])*t) for i in range(3)))
        d.ellipse([box[2]-S(150),box[1]-S(60),box[2]+S(60),box[1]+S(150)],fill=(255,255,255,18))
        d.rounded_rectangle(box,radius=S(14),outline=(57,65,90,255),width=2)
        text(box[0]+S(20),box[1]+S(18),"参考图",max(15,S(24)),(255,255,255),bold=True)
        text(box[0]+S(20),box[1]+S(50),"并排 & 同列都行",max(10,S(13)),(255,255,255))
        d.rectangle([box[0],box[3]-S(44),box[2],box[3]],fill=(8,10,14,190))
        text(box[0]+S(14),box[3]-S(29),n["text"],max(11,S(13)),(255,255,255))
        bw,bh=S(76),S(20)
        d.rounded_rectangle([box[2]-bw-S(8),box[1]+S(8),box[2]-S(8),box[1]+S(8)+bh],radius=bh//2,fill=(15,18,25,215),outline=(58,67,86,255))
        text(box[2]-bw/2-S(8),box[1]+S(8)+bh/2,"%d × %d"%(n["w"],n["h"]),max(9,S(10)),(185,195,216),anchor="mm")
    else:
        for i in range(3):
            d.ellipse([box[0]+S(9),box[1]+S(7)+i*S(4),box[0]+S(11),box[1]+S(9)+i*S(4)],fill=(120,128,152,255))
        fnt=font(max(12,S(15)))
        yy=box[1]+S(10)
        for ln in n["text"].split("\n"):
            text(box[0]+S(14),yy,ln,max(12,S(15)),(232,236,244)); yy+=S(23)

# 顶部提示
hint="拖空白平移 · 空格+拖任何位置 · 滚轮缩放 · 框选对齐 · 图文卡片可拖动图片下沿调高度"
d.rounded_rectangle([W/2-420,16,W/2+420,74],radius=S(12),fill=(27,32,48,245),outline=(51,59,80,255))
text(W/2-404,28,"操作提示",13,(219,228,255),bold=True)
text(W/2-404,50,hint,11,(170,180,204))

# 底部
d.rounded_rectangle([16,H-50,470,H-14],radius=S(10),fill=(26,30,41,240),outline=(44,51,68,255))
text(32,H-40,"%d%%   已选 2 个   图文卡片 · 内容完整性核验通过   载入示例 · 导出 JSON"%round(k*100),12,(159,176,216))

out=os.path.join(HERE,"preview-demo.png"); img.save(out)
print("saved",out,img.size)