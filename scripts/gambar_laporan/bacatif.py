import tifffile, zlib, numpy as np
def baca_tif(path, step=1):
    t=tifffile.TiffFile(path); p=t.pages[0]
    H,W=p.shape[:2]; tw,th=p.tilewidth,p.tilelength; dt=np.dtype(p.dtype)
    if p.predictor!=3 or p.compression!=8:
        return p.asarray()[::step,::step]
    nb=dt.itemsize; ntx=(W+tw-1)//tw; nty=(H+th-1)//th
    out=np.empty((nty*th,ntx*tw),dtype=dt)
    fh=t.filehandle
    for i,(off,cnt) in enumerate(zip(p.dataoffsets,p.databytecounts)):
        ty,tx=divmod(i,ntx)
        fh.seek(off); raw=zlib.decompress(fh.read(cnt))
        b=np.frombuffer(raw,np.uint8).reshape(th,tw*nb)
        b=np.cumsum(b,axis=1,dtype=np.uint8)            # horizontal differencing
        b=b.reshape(th,nb,tw).transpose(0,2,1)         # byte planes -> samples (MSB first)
        v=np.ascontiguousarray(b).view(dt.newbyteorder('>')).reshape(th,tw)
        out[ty*th:(ty+1)*th,tx*tw:(tx+1)*tw]=v.astype(dt)
    return out[:H,:W][::step,::step]
