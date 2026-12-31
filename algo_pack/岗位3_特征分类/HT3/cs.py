from pathlib import Path, PurePosixPath
import csv, io, zipfile, re, html, base64
import numpy as np
import soundfile as sf
from scipy.fft import rfft, dct
# frames = np.lib.stride_tricks.sliding_window_view(np.pad(y,1024),2048)[::512]
# spec = rfft(frames * model['window']).astype('complex64').T
# mel = model['mel'] @ (abs(spec)**2)
# db = 10 * np.log10(np.maximum(mel,1e-10))
# db = np.maximum(db,db.max()-80)
# return dct(db,type=2,axis=0,norm='ortho')[:13].mean(axis=1)


