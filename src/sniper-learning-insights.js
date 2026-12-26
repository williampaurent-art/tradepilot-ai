const OUTCOMES = new Set(["WIN", "LOSS", "TIMEOUT"]);
const SETUP_FIELDS = ["trigger", "marketPhase", "volatility"];
function wilson(wins,total){if(!total)return null;const z=1.96,p=wins/total,z2=z*z,d=1+z2/total,c=(p+z2/(2*total))/d,m=z*Math.sqrt(p*(1-p)/total+z2/(4*total*total))/d;return{lower:Number((Math.max(0,c-m)*100).toFixed(1)),upper:Number((Math.min(1,c+m)*100).toFixed(1)),confidence:0.95,method:"Wilson"};}
export function normalizeInstrumentCode(value){return String(value||"").toUpperCase().replace(/[^A-Z0-9]/g,"");}
export function filterSniperSamplesByInstrument(samples=[],instrument=null){const rows=Array.isArray(samples)?samples:[];const key=normalizeInstrumentCode(instrument);return key?rows.filter(sample=>normalizeInstrumentCode(sample?.instrument)===key):rows;}
export function selectInstrumentShadowState(instrument,goldState={},btcState={}){return normalizeInstrumentCode(instrument)==="BTCUSD"?btcState:goldState;}
function summarize(rows){const wins=rows.filter(x=>x.outcome==="WIN").length,losses=rows.filter(x=>x.outcome==="LOSS").length,timeouts=rows.filter(x=>x.outcome==="TIMEOUT").length,total=wins+losses+timeouts;return{samples:total,wins,losses,timeouts,winRate:total?Number((wins/total*100).toFixed(1)):null,confidence95:wilson(wins,total)};}
export function buildSniperLearningInsights(samples=[],instrument=null){
 const scoped=filterSniperSamplesByInstrument(samples,instrument);
 const rows=scoped.filter(x=>OUTCOMES.has(x?.outcome));
 const bands=[{label:"50-59",min:50,max:59},{label:"60-69",min:60,max:69},{label:"70-79",min:70,max:79},{label:"80-100",min:80,max:100}],byScore=[];
 for(const direction of ["BUY","SELL"])for(const band of bands){const group=rows.filter(x=>x.direction===direction&&Number(x.score)>=band.min&&Number(x.score)<=band.max);byScore.push({direction,scoreBand:band.label,...summarize(group)});}
 const bySetup={};
 for(const field of SETUP_FIELDS){const groups=new Map();for(const sample of rows){const value=String(sample.features?.[field]??"").trim();if(!value||value==="null"||value==="undefined")continue;const key=sample.direction+"::"+value;if(!groups.has(key))groups.set(key,{direction:sample.direction,setup:value,rows:[]});groups.get(key).rows.push(sample);}
 bySetup[field]=[...groups.values()].map(g=>({direction:g.direction,setup:g.setup,...summarize(g.rows)})).filter(g=>g.samples>=5).sort((a,b)=>b.samples-a.samples||(a.winRate??0)-(b.winRate??0)).slice(0,12);}
 const mature=rows.length>=30;
 return{instrument:instrument?normalizeInstrumentCode(instrument):"ALL_INSTRUMENTS",mode:"APPRENTISSAGE_CONTROLE",status:mature?"DONNEES_EN_COURS_D_ANALYSE":"COLLECTE_EN_COURS",totalResolved:rows.length,pending:scoped.filter(x=>x?.outcome==="PENDING").length,byScore,bySetup,setupBreakdownMinimumSamples:5,
 corrections:{automaticAdjustmentEnabled:true,policy:"Ajustement du score limité à -4/+2 points, uniquement par direction/régime avec au moins 30 résultats et intervalle de Wilson à 95 % entièrement d'un côté du seuil historique de 60 %.",strategyRulesAutoRewritten:false,setupBreakdownsAffectLiveSignals:false,reason:"Les ventilations par setup servent à repérer les configurations faibles. Elles ne changent aucune règle live; les corrections de score restent bornées et fondées sur les résultats observés."},
 limitations:["Les résultats sont estimés à partir des bougies OHLC M1, pas des exécutions MT5 réelles.","Les frais, le slippage réel et les écarts bid/ask historiques ne sont pas entièrement connus.","Un résultat historique ne garantit pas le résultat du prochain signal."]};
}
