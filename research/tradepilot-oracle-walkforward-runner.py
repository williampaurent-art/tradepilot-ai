"""Offline research runner for TradePilot ORACLE fixed-spread walk-forward.

Requires: numpy, pandas, numba, lightgbm, scikit-learn.
Input: Dukascopy JSON.GZ with ts,o,h,l,c,v fields.
Ask is reconstructed as Bid + fixed spread. See protocol markdown.
Research only; never used by the production Worker.
"""
from pathlib import Path
import gzip, json
import numpy as np
import pandas as pd
from numba import njit
from lightgbm import LGBMClassifier, early_stopping, log_evaluation
from sklearn.metrics import roc_auc_score

SPREAD, TP, SL, MAX_HOLD = 0.20, 5.0, 5.0, 240

@njit
def make_labels(sample, ts, o, h, l, c):
    n, total = len(sample), len(ts)
    y_buy=np.full(n,-1,np.int8); y_sell=np.full(n,-1,np.int8)
    pnl_buy=np.zeros(n,np.float32); pnl_sell=np.zeros(n,np.float32)
    exit_index=np.full(n,-1,np.int64)
    for k in range(n):
        i=sample[k]
        if i+1>=total or ts[i+1]-ts[i]!=60: continue
        entry_buy=o[i+1]+SPREAD; entry_sell=o[i+1]
        buy_done=False; sell_done=False; last=i+1
        for j in range(i+1,min(total,i+1+MAX_HOLD)):
            if j>i+1 and ts[j]-ts[j-1]!=60: break
            last=j
            buy_tp=h[j]>=entry_buy+TP; buy_sl=l[j]<=entry_buy-SL
            sell_tp=l[j]+SPREAD<=entry_sell-TP
            sell_sl=h[j]+SPREAD>=entry_sell+SL
            if not buy_done and (buy_tp or buy_sl):
                # Stop wins on same-candle collision.
                y_buy[k]=1 if buy_tp and not buy_sl else 0
                pnl_buy[k]=TP if buy_tp and not buy_sl else -SL
                buy_done=True
            if not sell_done and (sell_tp or sell_sl):
                y_sell[k]=1 if sell_tp and not sell_sl else 0
                pnl_sell[k]=TP if sell_tp and not sell_sl else -SL
                sell_done=True
            if buy_done and sell_done: break
        if not buy_done:
            y_buy[k]=0
            pnl_buy[k]=c[last]-entry_buy
        if not sell_done:
            y_sell[k]=0
            pnl_sell[k]=entry_sell-(c[last]+SPREAD)
        exit_index[k]=last
    return y_buy,y_sell,pnl_buy,pnl_sell,exit_index

def build_features(df):
    ts=df.ts.to_numpy(np.int64); o=df.o.to_numpy(); h=df.h.to_numpy(); l=df.l.to_numpy(); c=df.c.to_numpy(); v=df.v.to_numpy()
    seg=np.r_[0,np.cumsum(np.diff(ts)!=60)]
    df=df.copy(); df['seg']=seg
    g=df.groupby('seg',sort=False,group_keys=False)
    feats={}
    def add(name,a): feats[name]=np.asarray(a,dtype=np.float32)
    ema={}
    for span in (9,21,50):
        ema[span]=g.c.transform(lambda s:s.ewm(span=span,adjust=False,min_periods=span).mean()).to_numpy()
    prev=g.c.shift(1).to_numpy()
    tr=np.maximum(h-l,np.maximum(np.abs(h-prev),np.abs(l-prev)))
    df['tr']=tr
    atr14=g.tr.transform(lambda s:s.ewm(alpha=1/14,adjust=False,min_periods=14).mean()).to_numpy()
    atr50=g.tr.transform(lambda s:s.ewm(alpha=1/50,adjust=False,min_periods=50).mean()).to_numpy()
    for span in (9,21,50): add(f'ema{span}_gap_atr',(ema[span]-c)/np.maximum(atr14,1e-5))
    add('ema9_21_gap_atr',(ema[9]-ema[21])/np.maximum(atr14,1e-5))
    add('atr14_over_atr50',atr14/np.maximum(atr50,1e-5))
    d=g.c.diff().to_numpy(); df['gain']=np.maximum(d,0); df['loss']=np.maximum(-d,0)
    ag=g.gain.transform(lambda s:s.ewm(alpha=1/14,adjust=False,min_periods=14).mean()).to_numpy()
    al=g.loss.transform(lambda s:s.ewm(alpha=1/14,adjust=False,min_periods=14).mean()).to_numpy()
    add('rsi14',100-100/(1+ag/np.maximum(al,1e-8)))
    for w in (5,15,30):
        ret=g.c.transform(lambda s:np.log(s/s.shift(w))).to_numpy()
        add(f'return_{w}_atr',ret/np.maximum(atr14,1e-5))
        add(f'realized_vol_{w}',g.c.transform(lambda s:s.pct_change().rolling(w,min_periods=w).std()).to_numpy())
    hi20=g.h.transform(lambda s:s.rolling(20,min_periods=20).max()).to_numpy()
    lo20=g.l.transform(lambda s:s.rolling(20,min_periods=20).min()).to_numpy()
    hi50=g.h.transform(lambda s:s.rolling(50,min_periods=50).max()).to_numpy()
    lo50=g.l.transform(lambda s:s.rolling(50,min_periods=50).min()).to_numpy()
    rng=np.maximum(h-l,1e-6)
    add('candle_body_atr',(c-o)/np.maximum(atr14,1e-5)); add('candle_range_atr',rng/np.maximum(atr14,1e-5))
    add('close_location',(c-l)/rng); add('upper_wick_ratio',(h-np.maximum(o,c))/rng); add('lower_wick_ratio',(np.minimum(o,c)-l)/rng)
    for w,hi,lo in ((20,hi20,lo20),(50,hi50,lo50)):
        add(f'distance_high{w}_atr',(hi-c)/np.maximum(atr14,1e-5)); add(f'distance_low{w}_atr',(c-lo)/np.maximum(atr14,1e-5))
    vma=g.v.transform(lambda s:s.rolling(30,min_periods=30).mean()).to_numpy()
    add('volume_ratio',v/np.maximum(vma,1e-9))
    dt=pd.to_datetime(ts,unit='s',utc=True)
    add('utc_hour_sin',np.sin(2*np.pi*dt.hour.to_numpy()/24)); add('utc_hour_cos',np.cos(2*np.pi*dt.hour.to_numpy()/24)); add('utc_weekday',dt.dayofweek.to_numpy())
    for tf in (300,900):
        bucket=(ts//tf)*tf
        z=pd.DataFrame({'bucket':bucket,'ts':ts,'c':c}).groupby('bucket',sort=True).agg(count=('ts','size'),first=('ts','min'),last=('ts','max'),close=('c','last'))
        need=tf//60; z=z[(z['count']==need)&(z['last']-z['first']==(need-1)*60)].copy()
        z['seg']=np.r_[0,np.cumsum(np.diff(z.index.to_numpy())!=tf)]
        z['fast']=z.groupby('seg',sort=False).close.transform(lambda s:s.ewm(span=9,adjust=False,min_periods=9).mean())
        z['slow']=z.groupby('seg',sort=False).close.transform(lambda s:s.ewm(span=21,adjust=False,min_periods=21).mean())
        z['trend']=z.fast-z.slow; z['slope']=z.groupby('seg',sort=False).fast.diff(3)
        available=z.index.to_numpy()+tf
        ix=np.searchsorted(available,ts+60,side='right')-1
        good=(ix>=0)&(available[np.maximum(ix,0)]<=ts+60)
        ix=np.maximum(ix,0)
        add(f'm{tf//60}_trend_atr',np.where(good,z.trend.to_numpy()[ix]/np.maximum(atr14,1e-5),np.nan))
        add(f'm{tf//60}_slope_atr',np.where(good,z.slope.to_numpy()[ix]/np.maximum(atr14,1e-5),np.nan))
    sample=np.where(((ts+60)%300)==0)[0]
    X=pd.DataFrame({k:a[sample] for k,a in feats.items()}).replace([np.inf,-np.inf],np.nan)
    valid=np.isfinite(X.to_numpy()).all(axis=1)
    return ts,o,h,l,c,sample[valid],X.loc[valid].reset_index(drop=True),len(feats)

def portfolio_replay(prob, threshold, pnl, exits, signal_indices):
    selected=np.where(prob>=threshold)[0]
    selected=selected[np.argsort(signal_indices[selected])]
    trades=[]; next_allowed=-1
    for j in selected:
        if signal_indices[j]<=next_allowed: continue
        trades.append(float(pnl[j])); next_allowed=int(exits[j])
    a=np.asarray(trades)
    if len(a)==0: return {'trades':0,'tpFirstRate':None,'meanPnl':None,'profitFactor':None,'totalPnl':0.0}
    wins=a[a>0].sum(); losses=-a[a<0].sum()
    return {'trades':len(a),'tpFirstRate':float((a>=TP-1e-9).mean()),'meanPnl':float(a.mean()),'profitFactor':float(wins/losses) if losses>0 else None,'totalPnl':float(a.sum())}

def main(data_path, output_path):
    with gzip.open(data_path,'rt') as f: df=pd.DataFrame(json.load(f))
    ts,o,h,l,c,sample,X,nfeat=build_features(df)
    yb,ys,pb,ps,exits=make_labels(sample,ts,o,h,l,c)
    valid=(yb>=0)&(ys>=0)
    X=X.loc[valid].reset_index(drop=True); sample=sample[valid]
    yb,ys,pb,ps,exits=yb[valid],ys[valid],pb[valid],ps[valid],exits[valid]
    signal_ts=ts[sample]; outcome_ts=ts[exits]
    start,end=ts[0],ts[-1]; month=30*24*3600; folds=[]
    for k in range(6):
        tr_end=start+(18+k*6)*month; va_end=tr_end+6*month; te_end=va_end+6*month
        if te_end>end: break
        folds.append((tr_end,va_end,te_end))
    results=[]
    for fi,(tr_end,va_end,te_end) in enumerate(folds,1):
        tr=(signal_ts<tr_end)&(outcome_ts<tr_end)
        va=(signal_ts>=tr_end)&(signal_ts<va_end)&(outcome_ts<va_end)
        te=(signal_ts>=va_end)&(signal_ts<te_end)&(outcome_ts<te_end)
        fold={'fold':fi,'train':int(tr.sum()),'validation':int(va.sum()),'test':int(te.sum())}
        for name,y,pnl in [('BUY',yb,pb),('SELL',ys,ps)]:
            model=LGBMClassifier(n_estimators=100,learning_rate=.03,num_leaves=15,min_child_samples=350,colsample_bytree=.8,reg_lambda=5,max_bin=31,verbosity=-1,n_jobs=2)
            model.fit(X.loc[tr],y[tr],eval_set=[(X.loc[va],y[va])],callbacks=[early_stopping(20,verbose=False),log_evaluation(0)])
            pv=model.predict_proba(X.loc[va])[:,1]; pt=model.predict_proba(X.loc[te])[:,1]
            threshold=float(np.quantile(pv,.95))
            aucv=float(roc_auc_score(y[va],pv)); auct=float(roc_auc_score(y[te],pt))
            fold[name]={'bestIteration':int(model.best_iteration_ or 0),'aucValidation':aucv,'aucTest':auct,'validationBaseRate':float(y[va].mean()),'testBaseRate':float(y[te].mean()),'threshold':threshold,
              'validationTop5':portfolio_replay(pv,threshold,pnl[va],exits[va],sample[va]),
              'testTop5SameThreshold':portfolio_replay(pt,threshold,pnl[te],exits[te],sample[te])}
        results.append(fold); print(json.dumps(fold),flush=True)
    out={'assumptions':{'spread':SPREAD,'commission':0,'extraSlippage':0,'extraLatency':0,'tp':TP,'sl':SL,'maxHoldM1':MAX_HOLD,'sameBarStopFirst':True,'quoteGaps':'terminate at last executable close; no bridging','onePositionAtATime':True},
      'data':{'bars':len(df),'startUtc':pd.to_datetime(ts[0],unit='s',utc=True).isoformat(),'endUtc':pd.to_datetime(ts[-1],unit='s',utc=True).isoformat(),'samples':len(sample),'features':nfeat,'source':'Dukascopy Bid M1; Ask reconstructed as Bid + $0.20'},
      'folds':results,'decision':'Research diagnostic only; not production-approved.'}
    Path(output_path).write_text(json.dumps(out,indent=2)+'\n')
if __name__=='__main__':
    import sys
    main(sys.argv[1],sys.argv[2])
