import json, math, sys, numpy as np, tifffile, matplotlib
sys.path.insert(0,"/home/claude/gbr"); from bacatif import baca_tif
matplotlib.use("Agg"); import matplotlib.pyplot as plt
from matplotlib.colors import LightSource, ListedColormap, BoundaryNorm
from matplotlib.patches import Rectangle, Patch
from matplotlib.lines import Line2D
plt.rcParams.update({"font.family":"DejaVu Serif","font.size":8})
H="/mnt/user-data/uploads/digital twin--finpro digital twin/hasil/"
D="/home/claude/digital-twin-kipp-ikn/web/data/"
X0,Y0,R=466169.76,9894207.79,0.5; F=4
def baca(n,nd=-9999):
    a=baca_tif(H+n,F).astype("float32"); a[a==nd]=np.nan; return a
dtm=baca("DTM_05m.tif"); dsm=baca("DSM_05m.tif"); ndsm=baca("nDSM_05m.tif"); slp=baca("slope_05m_derajat.tif")
ny,nx=dtm.shape; ext=(X0,X0+nx*R*F,Y0-ny*R*F,Y0)
# lat/lon -> UTM 50S
a=6378137.0; f=1/298.257223563; e2=f*(2-f); ep2=e2/(1-e2); k0=0.9996; lon0=math.radians(117)
def ll2utm(lon,lat):
    p=math.radians(lat); l=math.radians(lon)
    N=a/math.sqrt(1-e2*math.sin(p)**2); T=math.tan(p)**2; C=ep2*math.cos(p)**2; A=(l-lon0)*math.cos(p)
    M=a*((1-e2/4-3*e2**2/64-5*e2**3/256)*p-(3*e2/8+3*e2**2/32+45*e2**3/1024)*math.sin(2*p)+(15*e2**2/256+45*e2**3/1024)*math.sin(4*p)-(35*e2**3/3072)*math.sin(6*p))
    E=k0*N*(A+(1-T+C)*A**3/6+(5-18*T+T*T+72*C-58*ep2)*A**5/120)+500000
    Nn=k0*(M+N*math.tan(p)*(A*A/2+(5-T+9*C+4*C*C)*A**4/24+(61-58*T+T*T+600*C-330*ep2)*A**6/720))+10000000
    return E,Nn
aoi=json.load(open(D+"aoi.geojson")); g=aoi["features"][0]["geometry"] if "features" in aoi else aoi["geometry"]
ring=g["coordinates"][0][0] if g["type"]=="MultiPolygon" else g["coordinates"][0]
AOI=np.array([ll2utm(*p[:2]) for p in ring]); print("aoi utm",AOI.min(0),AOI.max(0),ext)
ls=LightSource(azdeg=315,altdeg=45)
def ax_set(ax,ttl):
    ax.set_xlim(ext[0]-60,ext[1]+60); ax.set_ylim(ext[2]-60,ext[3]+60); ax.set_aspect("equal")
    ax.set_title(ttl,fontsize=9.5,fontweight="bold"); ax.tick_params(labelsize=6)
    ax.ticklabel_format(useOffset=False,style="plain")
    ax.xaxis.set_major_locator(matplotlib.ticker.MultipleLocator(1000)); ax.yaxis.set_major_locator(matplotlib.ticker.MultipleLocator(1000))
    ax.set_xlabel("E (m)",fontsize=6.5); ax.set_ylabel("N (m)",fontsize=6.5)
    ax.grid(color="#888",lw=0.25,ls=":")
    ax.plot(AOI[:,0],AOI[:,1],"k",lw=0.8)
    # skala & utara
    xs,ys=ext[0]+80,ext[2]+60
    for i in range(4): ax.add_patch(Rectangle((xs+i*250,ys),250,40,fc="k" if i%2==0 else "w",ec="k",lw=0.5))
    for i,t in [(0,"0"),(2,"500"),(4,"1000 m")]: ax.text(xs+i*250,ys+70,t,ha="center",fontsize=5.5)
    x,y=ext[1]-150,ext[3]-120; ax.annotate("",xy=(x,y),xytext=(x,y-380),arrowprops=dict(arrowstyle="-|>",color="k",lw=1.2)); ax.text(x,y+40,"U",ha="center",fontsize=8,fontweight="bold")
def shade(arr,cmap,vmin,vmax):
    z=np.where(np.isnan(arr),vmin,arr)
    rgb=ls.shade(z,cmap=plt.get_cmap(cmap),vert_exag=2,dx=R*F,dy=R*F,blend_mode="overlay",vmin=vmin,vmax=vmax)
    rgb[np.isnan(arr)]=(1,1,1,0); return rgb
def cbar(fig,ax,cmap,vmin,vmax,lab):
    sm=plt.cm.ScalarMappable(cmap=cmap,norm=plt.Normalize(vmin,vmax)); cb=fig.colorbar(sm,ax=ax,shrink=0.62,pad=0.02); cb.set_label(lab,fontsize=6.5); cb.ax.tick_params(labelsize=6)
note="Sistem koordinat: WGS 84 / UTM zona 50S (EPSG:32750) · Tinggi: MSL (asumsi) · Resolusi 0,5 m (ditampilkan 2 m) · Sumber: olahan point cloud KIPP IKN"
# Fig A: DTM & DSM
fig,axs=plt.subplots(1,2,figsize=(9.2,5.4),dpi=220)
for ax,arr,t,vmax in [(axs[0],dtm,"(a) Digital Terrain Model (DTM)",100),(axs[1],dsm,"(b) Digital Surface Model (DSM)",140)]:
    ax.imshow(shade(arr,"terrain",-5,vmax),extent=ext,interpolation="nearest"); ax_set(ax,t); cbar(fig,ax,"terrain",-5,vmax,"Elevasi (m MSL)")
fig.text(0.5,0.015,note,ha="center",fontsize=5.8,color="#444"); fig.tight_layout(rect=(0,0.03,1,1)); fig.savefig("g_dtm_dsm.png",dpi=220,bbox_inches="tight",pad_inches=0.08); plt.close(fig)
# Fig B: nDSM & kelas lereng
fig,axs=plt.subplots(1,2,figsize=(9.2,5.4),dpi=220)
hs=baca_tif(H+"hillshade_05m.tif",F).astype(float)/255
axs[0].imshow(np.where(np.isnan(dtm),np.nan,hs),extent=ext,cmap="gray",vmin=0,vmax=1,interpolation="nearest")
nd=np.where(ndsm<1,np.nan,ndsm); im=axs[0].imshow(nd,extent=ext,cmap="magma_r",vmin=0,vmax=60,alpha=0.92,interpolation="nearest")
ax_set(axs[0],"(a) normalized DSM (nDSM = DSM − DTM)"); cbar(fig,axs[0],"magma_r",0,60,"Tinggi objek di atas tanah (m)")
cls=np.full(slp.shape,np.nan); cls[slp<15]=0; cls[(slp>=15)&(slp<25)]=1; cls[(slp>=25)&(slp<35)]=2; cls[slp>=35]=3
cm=ListedColormap(["#a5d6a7","#fff176","#ffa726","#d32f2f"])
axs[1].imshow(cls,extent=ext,cmap=cm,vmin=-0.5,vmax=3.5,interpolation="nearest"); ax_set(axs[1],"(b) Kelas kemiringan lereng"); cb2=fig.colorbar(im,ax=axs[1],shrink=0.62,pad=0.02); cb2.ax.set_visible(False)
axs[1].legend(handles=[Patch(fc=c,label=l) for c,l in zip(cm.colors,["0–15° (352,7 ha)","15–25° (107,3 ha)","25–35° (62,5 ha)","> 35° (40,0 ha)"])]+[Line2D([],[],color="k",lw=0.8,label="Batas AOI")],loc="lower right",fontsize=6,framealpha=0.92)
fig.text(0.5,0.015,note,ha="center",fontsize=5.8,color="#444"); fig.tight_layout(rect=(0,0.03,1,1)); fig.savefig("g_ndsm_lereng.png",dpi=220,bbox_inches="tight",pad_inches=0.08); plt.close(fig)
from PIL import Image
for n in ["g_dtm_dsm","g_ndsm_lereng"]:
    im=Image.open(n+".png"); print(n,im.size); im.thumbnail((1100,1100)); im.save("p_"+n+".png")
