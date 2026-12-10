import matplotlib; matplotlib.use("Agg"); import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch
plt.rcParams.update({"font.family":"DejaVu Serif"})
fig,ax=plt.subplots(figsize=(8.4,4.6),dpi=200); ax.set_xlim(0,100); ax.set_ylim(6.5,61.5); ax.axis("off")
def box(x,y,w,h,t,fc,fs=7.2,b=False):
    ax.add_patch(FancyBboxPatch((x,y),w,h,boxstyle="round,pad=0.4,rounding_size=1.2",fc=fc,ec="#37474f",lw=0.8))
    ax.text(x+w/2,y+h/2,t,ha="center",va="center",fontsize=fs,fontweight="bold" if b else "normal",wrap=True)
def ar(x1,y1,x2,y2): ax.annotate("",xy=(x2,y2),xytext=(x1,y1),arrowprops=dict(arrowstyle="-|>",color="#37474f",lw=0.9))
cols=[("Data mentah","#eceff1"),("Tahap A\nPersiapan data","#e3f2fd"),("Tahap B\nModel 3D kota","#e8f5e9"),("Tahap C–D\nWeb & data dinamis","#fff3e0")]
X=[1,26,51,76]; W=22
for (t,c),x in zip(cols,X): box(x,54,W,6,t,c,8,True)
# kolom 1
box(X[0],43,W,7,"Point cloud LAZ\n364,7 juta titik","#eceff1")
box(X[0],32,W,7,"Orthophoto ECW\n5,1 cm","#eceff1")
box(X[0],21,W,7,"Batas AOI (SHP)\n572 ha","#eceff1")
box(X[0],8,W,9,"Cek CRS & tinggi\nUTM 50S, asumsi MSL","#eceff1")
# kolom 2
box(X[1],43,W,7,"Decimation 1/8\nfilter noise ELM + SOR","#e3f2fd")
box(X[1],32,W,7,"Klasifikasi ground\nSMRF (window 60 m)","#e3f2fd")
box(X[1],21,W,7,"DTM & DSM 0,5 m\nnDSM = DSM − DTM","#e3f2fd")
box(X[1],8,W,9,"Hillshade, lereng,\nkontur, ortho GeoTIFF","#e3f2fd")
# kolom 3
box(X[2],43,W,7,"Footprint dari nDSM\n+ ExG + kekasaran","#e8f5e9")
box(X[2],32,W,7,"LOD1: ekstrusi\n40 bangunan beratribut","#e8f5e9")
box(X[2],21,W,7,"LOD2: fitting atap\nke DSM → CityJSON","#e8f5e9")
box(X[2],8,W,9,"Validasi vs DSM,\nkualitas data, analisis","#e8f5e9")
# kolom 4
box(X[3],43,W,7,"Cesium ion: terrain,\nimagery, 3D Tiles","#fff3e0")
box(X[3],32,W,7,"CesiumJS: layer, klik\natribut, LOD1/LOD2","#fff3e0")
box(X[3],21,W,7,"REST API: Open-Meteo,\nAir Quality, TomTom","#fff3e0")
box(X[3],8,W,9,"GitHub Pages\nURL publik","#fff3e0")
for x in X:
    for y1,y2 in [(43,39.6),(32,28.6),(21,17.6)]: ar(x+W/2,y1,x+W/2,y2+0.4)
for i in range(3):
    ar(X[i]+W+0.4,46.5,X[i+1]-0.4,46.5)
ar(X[0]+W+0.4,35.5,X[1]-0.4,35.5)
ar(X[2]+W+0.4,35.5,X[3]-0.4,35.5)
ar(X[1]+W+0.4,24.5,X[2]-0.4,24.5)
ar(X[2]+W+0.4,12.5,X[3]-0.4,12.5)
fig.tight_layout(); fig.savefig("g_alur.png",dpi=200)
