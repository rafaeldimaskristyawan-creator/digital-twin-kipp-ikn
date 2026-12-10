import json, math, numpy as np, matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Polygon as MPoly, FancyArrow, Rectangle, Patch
from matplotlib.collections import PatchCollection, LineCollection
from matplotlib.lines import Line2D
from PIL import Image
D="/home/claude/digital-twin-kipp-ikn/web/data/"
plt.rcParams.update({"font.family":"DejaVu Serif","font.size":9})
aoi=json.load(open(D+"aoi.geojson"))
def ring(g):
    c=g["coordinates"]; return c[0][0] if g["type"]=="MultiPolygon" else c[0]
AOI=np.array(ring(aoi["features"][0]["geometry"]) if "features" in aoi else ring(aoi["geometry"]))
bld=json.load(open(D+"bangunan_lod1.geojson"))["features"]
W,S,E,N=116.6959323,-0.9880896,116.7224606,-0.9571214
M=111320.0  # m per derajat (dekat ekuator)
def kerangka(judul, figsize=(6.3,6.6)):
    fig,ax=plt.subplots(figsize=figsize,dpi=200)
    ax.set_xlim(W-0.0012,E+0.0012); ax.set_ylim(S-0.0012,N+0.0012); ax.set_aspect("equal")
    ax.set_facecolor("#f4f4f2")
    ax.tick_params(labelsize=7)
    ax.xaxis.set_major_formatter(matplotlib.ticker.FuncFormatter(lambda v,_: f"{v:.3f}°BT"))
    ax.yaxis.set_major_formatter(matplotlib.ticker.FuncFormatter(lambda v,_: f"{-v:.3f}°LS"))
    ax.grid(color="#999",lw=0.3,ls=":")
    ax.set_title(judul,fontsize=11,fontweight="bold",pad=8)
    return fig,ax
def aoi_line(ax,c="#111"):
    ax.plot(AOI[:,0],AOI[:,1],color=c,lw=1.1,label="Batas AOI")
def hiasan(ax,catatan="Sistem koordinat: WGS 84 (data sumber UTM 50S / EPSG:32750)"):
    x0,y0=E-0.0002,N-0.0005
    ax.annotate("",xy=(x0,y0),xytext=(x0,y0-0.0028),arrowprops=dict(arrowstyle="-|>",color="k",lw=1.5))
    ax.text(x0,y0+0.0002,"U",ha="center",va="bottom",fontsize=10,fontweight="bold")
    L=1000/M; xs,ys=W+0.0005,S-0.0007
    for i in range(4):
        ax.add_patch(Rectangle((xs+i*L/4,ys),L/4,0.00035,fc="k" if i%2==0 else "w",ec="k",lw=0.6))
    for i,t in [(0,"0"),(2,"500"),(4,"1000")]:
        ax.text(xs+i*L/4,ys+0.0005,t,ha="center",fontsize=6.5)
    ax.text(xs+L+0.0002,ys,"m",ha="left",va="bottom",fontsize=6.5)
    ax.figure.text(0.5,0.012,catatan+" · Sumber: olahan point cloud & orthophoto KIPP IKN",ha="center",fontsize=6.5,color="#444")
def simpan(fig,nama):
    fig.tight_layout(rect=(0,0.02,1,1)); fig.savefig(nama,dpi=200); plt.close(fig); print("ok",nama)
def overlay(ax,png,meta):
    b=json.load(open(D+meta)); im=Image.open(D+png).convert("RGBA")
    im=im.resize((im.width//2,im.height//2),Image.NEAREST)
    ax.imshow(np.asarray(im),extent=(b["west"],b["east"],b["south"],b["north"]),interpolation="nearest",zorder=2)
def poly_bangunan(ax,warna,lw=0.4,ec="#222",z=4):
    ps=[]
    for f,c in zip(bld,warna):
        r=np.array(ring(f["geometry"])); ax.add_patch(MPoly(r,closed=True,fc=c,ec=ec,lw=lw,zorder=z))

# --- 1. footprint + kontur
fig,ax=kerangka("Peta Footprint Bangunan LOD1 dan Kontur 10 m")
k=json.load(open(D+"kontur_10m.geojson"))["features"]
segs=[];el=[]
for f in k:
    g=f["geometry"]; lines=g["coordinates"] if g["type"]=="MultiLineString" else [g["coordinates"]]
    for l in lines: segs.append(np.array(l)[:,:2]); el.append(f["properties"]["elev"])
el=np.array(el); lc=LineCollection(segs,array=el,cmap="terrain",lw=0.45,zorder=1); ax.add_collection(lc)
cb=fig.colorbar(lc,ax=ax,shrink=0.55,pad=0.02); cb.set_label("Elevasi kontur (m MSL)",fontsize=8); cb.ax.tick_params(labelsize=7)
cm=plt.get_cmap("Reds"); t=np.array([f["properties"]["tinggi_m"] for f in bld])
poly_bangunan(ax,[cm(0.3+0.7*min(1,v/60)) for v in t],z=5)
for f in bld:
    r=np.array(ring(f["geometry"])); c=r.mean(0)
    if f["properties"]["tinggi_m"]>=30: ax.text(c[0],c[1],f["properties"]["id"][-3:],fontsize=4.5,ha="center",va="center",zorder=6)
aoi_line(ax)
ax.legend(handles=[Line2D([],[],color="k",lw=1.1,label="Batas AOI"),Patch(fc=cm(0.45),ec="#222",label="Footprint bangunan (40)"),Line2D([],[],color="#6a9",lw=0.8,label="Kontur 10 m (DTM)")],loc="lower right",fontsize=7,framealpha=0.9)
hiasan(ax); simpan(fig,"g_footprint.png")

# --- 2. kerapatan + void
fig,axs=plt.subplots(1,2,figsize=(9.2,5.6),dpi=200)
for ax,ttl in zip(axs,["(a) Kerapatan point cloud","(b) Area tanpa data"]):
    ax.set_xlim(W-0.0008,E+0.0008); ax.set_ylim(S-0.0008,N+0.0008); ax.set_aspect("equal"); ax.set_facecolor("#f4f4f2")
    ax.tick_params(labelsize=6); ax.set_title(ttl,fontsize=10,fontweight="bold")
    ax.xaxis.set_major_formatter(matplotlib.ticker.FuncFormatter(lambda v,_: f"{v:.3f}°"))
    ax.yaxis.set_major_formatter(matplotlib.ticker.FuncFormatter(lambda v,_: f"{v:.3f}°"))
    ax.locator_params(axis="x",nbins=4)
overlay(axs[0],"kerapatan_pc.png","kerapatan_pc.json"); aoi_line(axs[0])
stops=np.array([[0,13,8,135],[10,84,2,163],[20,139,10,165],[30,185,50,137],[40,219,92,104],[55,244,136,73],[75,254,188,43],[100,240,249,33]])
from matplotlib.colors import LinearSegmentedColormap, Normalize
cmd=LinearSegmentedColormap.from_list("k",[(s[0]/100,s[1:]/255) for s in stops])
sm=plt.cm.ScalarMappable(cmap=cmd,norm=Normalize(0,100)); cb=fig.colorbar(sm,ax=axs[0],shrink=0.7,pad=0.02); cb.set_label("titik/m² (≥100)",fontsize=7); cb.ax.tick_params(labelsize=6)
overlay(axs[1],"void_data.png","void_data.json"); aoi_line(axs[1]); poly_bangunan(axs[1],["#90a4ae"]*len(bld),lw=0.2)
axs[1].legend(handles=[Patch(fc="#ff1744",label="Tanpa data (22,9 ha; 4,0%)"),Patch(fc="#90a4ae",label="Footprint bangunan"),Line2D([],[],color="k",label="Batas AOI")],loc="lower right",fontsize=6.5)
fig.text(0.5,0.01,"Rata-rata 63,7 titik/m², median 43,3 titik/m² · WGS 84 · Sumber: olahan point cloud KIPP IKN",ha="center",fontsize=6.5,color="#444")
fig.tight_layout(rect=(0,0.03,1,1)); fig.savefig("g_kerapatan.png",dpi=200); plt.close(fig); print("ok kerapatan")

# --- 3. lereng curam + kerentanan longsor
fig,ax=kerangka("Peta Lereng Curam dan Kerentanan Longsor Bangunan")
overlay(ax,"lereng_curam.png","lereng_curam.json")
r=json.load(open(D+"risiko_longsor.json"))["bangunan"]
wk={"Tinggi":"#c62828","Sedang":"#f9a825","Rendah":"#2e7d32"}
poly_bangunan(ax,[wk[r[f["properties"]["id"]]["kerentanan"]] for f in bld],lw=0.5,z=5)
aoi_line(ax)
ax.legend(handles=[Patch(fc=(1,.92,.23,.47),label="Lereng 15–25°"),Patch(fc=(1,.6,0,.65),label="Lereng 25–35°"),Patch(fc=(.9,.22,.21,.78),label="Lereng > 35°"),
  Patch(fc=wk["Tinggi"],ec="k",label="Kerentanan tinggi (10)"),Patch(fc=wk["Sedang"],ec="k",label="Kerentanan sedang (24)"),Patch(fc=wk["Rendah"],ec="k",label="Kerentanan rendah (6)"),Line2D([],[],color="k",label="Batas AOI")],loc="lower right",fontsize=6.5,framealpha=0.92)
hiasan(ax); simpan(fig,"g_longsor.png")

# --- 4. validasi LOD2
v=json.load(open("/home/claude/digital-twin-kipp-ikn/hasil/validasi_lod2.json"))["per_bangunan"]
ids=sorted(v,key=lambda i:-v[i]["rmse_lod1_m"])
fig,ax=plt.subplots(figsize=(8,3.6),dpi=200)
x=np.arange(len(ids)); ax.bar(x-0.2,[v[i]["rmse_lod1_m"] for i in ids],0.4,label="LOD1",color="#90a4ae")
ax.bar(x+0.2,[v[i]["rmse_lod2_m"] for i in ids],0.4,label="LOD2",color="#1565c0")
ax.set_xticks(x); ax.set_xticklabels([i[-3:] for i in ids],rotation=90,fontsize=6); ax.set_ylabel("RMSE atap vs DSM (m)")
ax.set_xlabel("ID bangunan (BLD-xxx)"); ax.legend(fontsize=8); ax.grid(axis="y",ls=":",lw=0.4)
ax.set_title("RMSE Permukaan Atap terhadap DSM 0,5 m per Bangunan",fontsize=10,fontweight="bold")
fig.tight_layout(); fig.savefig("g_validasi.png",dpi=200); plt.close(fig); print("ok val")

# --- 5. hipsometri / genangan
h=json.load(open(D+"hipsometri.json")); print(list(h.keys())[:10])
