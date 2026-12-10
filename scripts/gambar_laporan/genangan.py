import json,numpy as np,matplotlib
matplotlib.use("Agg"); import matplotlib.pyplot as plt
plt.rcParams.update({"font.family":"DejaVu Serif","font.size":9})
h=json.load(open('/home/claude/digital-twin-kipp-ikn/web/data/hipsometri.json'))
z=np.array(h['z']); LB=np.array(h['luas_bawah']); ZS=np.array(h['zsum_bawah'])
tamp=lambda x: x*np.interp(x,z,LB)-np.interp(x,z,ZS)
h0=h['z_p01']; A=h['luas_total_m2']; C=0.7
def level(mm):
    t=tamp(h0)+mm/1000*C*A; lo,hi=h0,h['z_max']
    for _ in range(60):
        m=(lo+hi)/2
        if tamp(m)<t: lo=m
        else: hi=m
    return (lo+hi)/2
print(level(100),level(200)); import sys
b=json.load(open('/home/claude/digital-twin-kipp-ikn/web/data/bangunan_lod1.geojson'))['features']
zd=np.sort([f['properties']['z_dasar_m'] for f in b])
P=np.linspace(0,2500,200); L=[level(p) for p in P]
fig,ax=plt.subplots(1,2,figsize=(8.4,3.5),dpi=200)
ax[0].plot(P,L,color="#1565c0",lw=1.6)
ax[0].axhline(zd[0],color="#c62828",ls="--",lw=1); ax[0].text(40,zd[0]+0.5,f"Dasar bangunan terendah ({zd[0]:.1f} m MSL)".replace(".",","),color="#c62828",fontsize=7)
for mm in (100,200):
    l=level(mm); ax[0].plot(mm,l,"o",color="k",ms=3); ax[0].annotate(f"{mm} mm → {l:.2f} m".replace(".",","),(mm,l),xytext=(mm+150,l-3),fontsize=7,arrowprops=dict(arrowstyle="-",lw=0.5))
ax[0].set_xlabel("Curah hujan (mm, C = 0,70)"); ax[0].set_ylabel("Muka air (m MSL)"); ax[0].grid(ls=":",lw=0.4)
ax[0].set_title("(a) Curah hujan vs muka air",fontsize=9.5,fontweight="bold")
lv=np.linspace(h0,40,300); n=[(zd<x).sum() for x in lv]
ax[1].step(lv,n,where="post",color="#1565c0"); ax[1].set_xlabel("Muka air (m MSL)"); ax[1].set_ylabel("Jumlah bangunan terdampak")
ax[1].grid(ls=":",lw=0.4); ax[1].set_title("(b) Muka air vs bangunan terdampak",fontsize=9.5,fontweight="bold")
fig.tight_layout(); fig.savefig("g_genangan.png",dpi=200)

lo,hi=0,5000
for _ in range(60):
    m=(lo+hi)/2
    if level(m)<zd[0]: lo=m
    else: hi=m
print("hujan kritis",m, "zd0",zd[0])
