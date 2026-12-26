const RESOLVED = new Set(["WIN", "LOSS"]);
function trend(value) {
 const s=String(value||"").trim().toUpperCase();
 if (/^(BUY|ACHAT|BULL|BULLISH|UP|HAUSSE|HAUSSIER|HAUSSIERE)$/.test(s)) return "BUY";
 if (/^(SELL|VENTE|BEAR|BEARISH|DOWN|BAISSE|BAISSIER|BAISSIERE)$/.test(s)) return "SELL";
 return null;
}
function qualifies(id,s) {
 const d=s.direction,f=s.features||{},m1=trend(f.trendM1),m5=trend(f.trendM5),m15=trend(f.trendM15),score=Number(s.score),adx=Number(f.adxM1);
 if (d!=="BUY"&&d!=="SELL") return false;
 if (id==="STRICT_MTF_SCORE70_V1") return score>=70&&m1===d&&m5===d&&m15===d;
 if (id==="CONSERVATIVE_SCORE80_ADX20_V1") return score>=80&&m1===d&&m5===d&&m15===d&&Number.isFinite(adx)&&adx>=20;
 if (id==="EARLY_MOMENTUM_M1_M5_V1") return score>=65&&m1===d&&m5===d&&(!m15||m15===d);
 if (id==="XAUUSD_STRICT_MTF_V1"||id==="BTCUSD_STRICT_MTF_V1") return String(s.instrument||"").toUpperCase().replace("/","")===(id.startsWith("XAU")?"XAUUSD":"BTCUSD")&&score>=70&&m1===d&&m5===d&&m15===d;
 return false;
}
function add(bucket,s) {
 const sl=Number(s.stopMove),tp=Number(s.targetMove); if(!Number.isFinite(sl)||sl<=0||!Number.isFinite(tp)||tp<=0)return false;
 bucket.trades++; if(s.outcome==="WIN"){bucket.wins++;bucket.grossRProxy+=tp/sl;}else{bucket.losses++;bucket.grossRProxy-=1;} return true;
}
function dailyMap(rows,filter) {
 const days=new Map();let count=0;
 for(const s of rows){if(filter&&!filter(s))continue;const ts=Number(s.createdAt);if(!Number.isFinite(ts))continue;const p=new Date(ts).toISOString().slice(0,10);
 if(!days.has(p))days.set(p,{period:p,trades:0,wins:0,losses:0,grossRProxy:0});if(add(days.get(p),s))count++;}
 const daily=[...days.values()].sort((a,b)=>a.period.localeCompare(b.period)).map(x=>({...x,grossRProxy:Number(x.grossRProxy.toFixed(4)),winRate:Number((x.wins/x.trades*100).toFixed(1))}));
 return {daily,count};
}
export function buildQuantumResearchLedger(samples=[]) {
 const rows=Array.isArray(samples)?samples:[],resolved=rows.filter(s=>RESOLVED.has(s?.outcome));
 const pending=rows.filter(s=>s?.outcome==="PENDING").length,timeouts=rows.filter(s=>s?.outcome==="TIMEOUT").length;
 const base=dailyMap(resolved,null);
 const ids=["STRICT_MTF_SCORE70_V1","CONSERVATIVE_SCORE80_ADX20_V1","EARLY_MOMENTUM_M1_M5_V1","XAUUSD_STRICT_MTF_V1","BTCUSD_STRICT_MTF_V1"];
 const variants={};for(const id of ids){const x=dailyMap(resolved,s=>qualifies(id,s));variants[id]={id,status:x.count?"TRACKING_GROSS_PROXY":"COLLECTING",qualifiedResolvedTrades:x.count,resolvedTrades:x.count,periods:x.daily.length,daily:x.daily};}
 const baselineMap=new Map(base.daily.map(x=>[x.period,x]));
 const periods=[...new Set([...base.daily.map(x=>x.period),...ids.flatMap(id=>variants[id].daily.map(x=>x.period))])].sort();
 const pairedGrossR=periods.map(p=>{const row={period:p,championGrossRProxy:baselineMap.get(p)?.grossRProxy??0};for(const id of ids)row[id]=variants[id].daily.find(x=>x.period===p)?.grossRProxy??0;return row;});
 const blockers=["Simulations OHLC M1, pas exécutions réelles.","Commissions et slippage non intégrés : rendements bruts indicatifs.","Les variantes sont des filtres fantômes appliqués aux signaux existants, pas des stratégies indépendantes.","Les anciennes données sans instrument ne peuvent pas être attribuées à XAUUSD ou BTCUSD."];
 return {status:resolved.length?"SHADOW_VARIANTS_GROSS_PROXY":"COLLECTING_BASELINE",baseline:{source:"CONFIRMED_SIGNAL_M1_OHLC_PAPER_OUTCOMES",resolvedTrades:base.count,periods:base.daily.length,pending,timeouts,daily:base.daily},challenger:{...variants.STRICT_MTF_SCORE70_V1,rules:{minimumScore:70,requiredTrendAlignment:["M1","M5","M15"],directionMustMatchSignal:true}},variants,pairedGrossR,promotion:"NONE",liveTrading:false,blockers,gateReady:false,nextRequiredStep:"Ajouter des coûts vérifiés et un flux challenger indépendant avant toute promotion."};
}

// Read-only aggregation of the genuinely independent virtual-entry journals.
// It deliberately reports gross R only: commissions and slippage are not
// captured by the shadow journal, so these rows cannot enter the cost-aware
// Champion/Challenger promotion gate.
export function buildIndependentShadowJournalLedger(shadowState = {}, instrument = "XAUUSD") {
 const requested=String(instrument||"").toUpperCase().replace("/","");
 if(!["XAUUSD","BTCUSD"].includes(requested)) return {instrument:requested,status:"INVALID_INSTRUMENT",strategies:{},gateReady:false};
 const strategies={};
 for(const [id,entry] of Object.entries(shadowState?.strategies||{})){
  const trades=Array.isArray(entry?.trades)?entry.trades:[];
  const scoped=trades.filter(t=>String(t?.instrument||"").toUpperCase().replace("/","")===requested);
  const dailyMap=new Map();
  let wins=0,losses=0,timeouts=0,pending=0,missingR=0,spreadTotal=0,spreadCount=0,valuedTimeouts=0;
  for(const t of scoped){
   if(t.outcome==="PENDING"){pending++;continue;}
   if(t.outcome==="TIMEOUT"){
    timeouts++;
    if(!Number.isFinite(t.rMultiple)){missingR++;continue;}
    valuedTimeouts++;
   }
   if(t.outcome!=="WIN"&&t.outcome!=="LOSS"&&t.outcome!=="TIMEOUT")continue;
   if(Number.isFinite(Number(t.spreadAtEntry))&&Number(t.spreadAtEntry)>=0){spreadTotal+=Number(t.spreadAtEntry);spreadCount++;}
   if(!Number.isFinite(t.rMultiple)){missingR++;continue;}
   if(t.outcome==="WIN")wins++;else if(t.outcome==="LOSS")losses++;
   const ts=Number(t.resolvedAt);
   if(!Number.isFinite(ts)){missingR++;continue;}
   const period=new Date(ts).toISOString().slice(0,10);
   const row=dailyMap.get(period)||{period,trades:0,wins:0,losses:0,timeouts:0,simulatedR:0};
   row.trades++;
   if(t.outcome==="WIN")row.wins++;
   else if(t.outcome==="LOSS")row.losses++;
   else row.timeouts++;
   row.simulatedR+=t.rMultiple;
   dailyMap.set(period,row);
  }
  const daily=[...dailyMap.values()].sort((a,b)=>a.period.localeCompare(b.period)).map(row=>({...row,simulatedR:Number(row.simulatedR.toFixed(4))}));
  strategies[id]={
   status:scoped.length?"SIMULATED_R_COSTS_INCOMPLETE":"COLLECTING",
   trades:scoped.length,wins,losses,timeouts,valuedTimeouts,pending,missingR,
   resolvedDirectionalTrades:wins+losses,
   averageEntrySpread:spreadCount?Number((spreadTotal/spreadCount).toFixed(5)):null,
   daily
  };
 }
 return {
  instrument:requested,status:"SIMULATED_R_COSTS_INCOMPLETE",strategies,
  accounting:{metric:"simulatedR",description:"R issu des règles de simulation. Les TIMEOUT valorisés peuvent inclure un proxy de spread d'entrée; ce n'est pas un rendement net réel.",timeoutSpreadProxy:"ENTRY_SPREAD_ONLY_FOR_MARK_TO_MARKET_TIMEOUTS"},
  costs:{spread:"Intégré de façon conservatrice aux niveaux TP/SL; proxy de spread d'entrée pour les TIMEOUT valorisés.",commissionR:"NOT_CAPTURED",slippageR:"NOT_CAPTURED"},
  timeoutTreatment:"Inclus uniquement si une clôture M1 complète et un spread d'entrée exploitable existent; sinon exclu des R journaliers.",
  gateReady:false,promotion:"NONE",liveTrading:false,
  blocker:"Les journaux ne disposent pas encore d'un ledger vérifié des coûts d'exécution; aucune comparaison nette ni promotion n'est autorisée."
 };
}
