/**
 * TradePilot M5 Next-Candle Forecast — research/observation only.
 * Consumes completed-candle dashboard frames. No order placement, no Telegram.
 * Scores are heuristic evidence scores, NOT calibrated probabilities.
 */
const clamp = (n, lo=0, hi=100) => Math.max(lo, Math.min(hi, n));
const finite = n => typeof n === "number" && Number.isFinite(n);
const sign = d => d === "HAUSSIER" ? 1 : d === "BAISSIER" ? -1 : 0;

function vote(name, score, evidence, available=true) {
  return { name, score: available ? clamp(Math.round(score), -100, 100) : 0,
    available, evidence: evidence.slice(0, 4) };
}


function detectM5RegimeTransition(analysis) {
  const bars=analysis?.candles||[];
  const valid=bar=>[bar?.open,bar?.high,bar?.low,bar?.close].every(finite)&&
    bar.high>=Math.max(bar.open,bar.close)&&bar.low<=Math.min(bar.open,bar.close)&&bar.high>=bar.low;
  if (bars.length<21 || !bars.slice(-21).every(valid)) {
    return {state:"INDETERMINE",direction:"NEUTRE",compressionRatio:null,expansionRatio:null,
      interpretation:"Historique M5 insuffisant ou bougies invalides pour détecter une transition."};
  }
  const sample=bars.slice(-21);
  const baseline=sample.slice(0,17);
  const recent=sample.slice(17,20);
  const current=sample[20];
  const averageRange=items=>items.reduce((sum,bar)=>sum+(bar.high-bar.low),0)/items.length;
  const baselineRange=averageRange(baseline);
  const recentRange=averageRange(recent);
  if (!(baselineRange>0)) return {state:"INDETERMINE",direction:"NEUTRE",compressionRatio:null,expansionRatio:null,
    interpretation:"Amplitude de référence M5 invalide."};
  const compressionRatio=recentRange/baselineRange;
  const expansionRatio=(current.high-current.low)/baselineRange;
  const closePosition=(current.close-current.low)/Math.max(current.high-current.low,1e-9);
  const bodyRatio=Math.abs(current.close-current.open)/Math.max(current.high-current.low,1e-9);
  const compressed=compressionRatio<=0.72;
  const expanded=expansionRatio>=1.35&&bodyRatio>=0.45;
  let state="RANGE",direction="NEUTRE",interpretation="Pas de transition range-expansion suffisamment nette.";
  if (compressed && expanded && closePosition>=0.75 && current.close>current.open) {
    state="EXPANSION_HAUSSIERE_APRES_COMPRESSION"; direction="HAUSSIER";
    interpretation="Compression M5 récente suivie d'une bougie d'expansion haussière clôturée.";
  } else if (compressed && expanded && closePosition<=0.25 && current.close<current.open) {
    state="EXPANSION_BAISSIERE_APRES_COMPRESSION"; direction="BAISSIER";
    interpretation="Compression M5 récente suivie d'une bougie d'expansion baissière clôturée.";
  } else if (compressed) {
    state="COMPRESSION"; interpretation="Compression M5 détectée : attendre une clôture d'expansion confirmée.";
  } else if (expanded) {
    state="EXPANSION_NON_QUALIFIEE"; interpretation="Expansion M5 détectée, mais sans compression préalable suffisamment nette.";
  }
  return {state,direction,compressionRatio:Number(compressionRatio.toFixed(3)),
    expansionRatio:Number(expansionRatio.toFixed(3)),baselineCandles:17,compressionCandles:3,
    interpretation,methodology:"Comparaison des amplitudes OHLC de 3 bougies M5 récentes à 17 bougies précédentes; expansion directionnelle exige corps >=45% de l'amplitude et clôture dans le quart extrême. Descriptif uniquement, sans pondération du signal."};
}

export function forecastNextM5({ results=[], quote=null, marketOpen=null, calendar=null, now=Date.now(), learningProfile=null }={}) {
  const byTf = Object.fromEntries(results.map(x => [x.timeframe, x]));
  const frame = tf => byTf[tf]?.ok && byTf[tf]?.analysis?.dataQuality?.ok ? byTf[tf].analysis : null;
  const m1=frame("M1"), m5=frame("M5"), m15=frame("M15"), h1=frame("H1"), h4=frame("H4"), d1=frame("D1");
  const frames=[m1,m5,m15,h1,h4,d1].filter(Boolean);
  const regimeTransition=detectM5RegimeTransition(m5);
  const agents=[];
  const add=(name,score,evidence,available=true)=>agents.push(vote(name,score,evidence,available));
  const ind=a=>a?.indicators||{};
  const trend=a=>sign(a?.trend?.direction);
  const push=(arr,cond,msg)=>{if(cond)arr.push(msg);};

  // 1 Trend structure
  {let s=0,e=[]; for(const [tf,a,w] of [["M5",m5,2],["M15",m15,2],["H1",h1,2],["H4",h4,1],["D1",d1,1]]) if(a){s+=trend(a)*w*12;push(e,!!trend(a),tf+" tendance "+a.trend.direction.toLowerCase());} add("Trend & régime",s,e,!!m5);}
  // 2 Momentum RSI
  {let s=0,e=[];for(const [tf,a,w] of [["M1",m1,1],["M5",m5,2],["M15",m15,1]])if(a){const r=ind(a).rsi14;if(finite(r)){const v=clamp((r-50)*1.1,-22,22);s+=v*w;push(e,Math.abs(v)>8,tf+" RSI "+r.toFixed(1));}}add("Momentum RSI",s,e,!!m5);}
  // 3 MACD impulse
  {let s=0,e=[];for(const [tf,a,w]of [["M1",m1,1],["M5",m5,2],["M15",m15,1]])if(a){const h=ind(a).macd?.histogram,p=ind(a).macd?.previousHistogram;if(finite(h)&&finite(p)){const v=(h>0?1:h<0?-1:0)*(Math.abs(h)>Math.abs(p)?1:0.55);s+=v*14*w;push(e,!!v,tf+" histogramme MACD "+(v>0?"accélère à la hausse":v<0?"accélère à la baisse":"neutre"));}}add("MACD & accélération",s,e,!!m5);}
  // 4 Directional pressure
  {let s=0,e=[];for(const [tf,a,w]of [["M5",m5,2],["M15",m15,1],["H1",h1,1]])if(a){const x=ind(a),p=x.plusDI,n=x.minusDI;if(finite(p)&&finite(n)){s+=clamp(p-n,-20,20)*w;push(e,Math.abs(p-n)>5,tf+" DI+ "+p.toFixed(1)+" / DI- "+n.toFixed(1));}}add("Pression DMI / ADX",s,e,!!m5);}
  // 5 Candle anatomy
  {let s=0,e=[];const bars=m5?.candles||[];const c=bars[bars.length-1];if(c){const range=Math.max(c.high-c.low,1e-9),body=c.close-c.open,closePos=(c.close-c.low)/range;const v=clamp((body/range)*30+(closePos-.5)*35,-35,35);s=v;push(e,Math.abs(v)>8,"Corps "+(body>=0?"haussier":"baissier")+", clôture "+Math.round(closePos*100)+"% de la bougie");}add("Price action M5",s,e,!!c);}
  // 6 Structure / break of structure
  {let s=0,e=[];for(const [tf,a,w]of [["M5",m5,2],["M15",m15,1],["H1",h1,1]])if(a){const st=a.structure||{};if(st.bos==="BOS_HAUSSIER"||st.choch==="CHOCH_HAUSSIER"){s+=18*w;e.push(tf+" cassure structurelle haussière");}if(st.bos==="BOS_BAISSIER"||st.choch==="CHOCH_BAISSIER"){s-=18*w;e.push(tf+" cassure structurelle baissière");}}add("Structure BOS / CHOCH",s,e,!!m5);}
  // 7 Liquidity sweep / rejection
  {let s=0,e=[];for(const [tf,a,w]of [["M5",m5,2],["M15",m15,1]])if(a){const l=a.liquidity||{};const sw=String(l.sweep||"");if(/LOW|BAS|SELL-SIDE/i.test(sw)){s+=15*w;e.push(tf+" balayage des plus bas");}if(/HIGH|HAUT|BUY-SIDE/i.test(sw)){s-=15*w;e.push(tf+" balayage des plus hauts");}}add("Liquidité & sweeps",s,e,!!m5);}
  // 8 Breakout intelligence — confirmed closes only; wicks alone are not breakouts.
  let breakout = { state:"INDETERMINE", direction:"NEUTRE", priorHigh:null, priorLow:null, compression:false };
  {
    const bars=m5?.candles||[];
    if (bars.length>=22) {
      const current=bars[bars.length-1], previous=bars.slice(-21,-1);
      const valid=bar=>[bar?.open,bar?.high,bar?.low,bar?.close].every(finite)&&bar.high>=Math.max(bar.open,bar.close)&&bar.low<=Math.min(bar.open,bar.close)&&bar.high>=bar.low;
      if (valid(current)&&previous.every(valid)) {
        const priorHigh=Math.max(...previous.map(bar=>bar.high));
        const priorLow=Math.min(...previous.map(bar=>bar.low));
        const atr=ind(m5).atr14;
        const buffer=finite(atr)&&atr>0?atr*0.08:0;
        const recent=bars.slice(-8,-1), baseline=bars.slice(-21,-8);
        const avgRange=items=>items.reduce((sum,bar)=>sum+(bar.high-bar.low),0)/items.length;
        const compression=recent.length===7&&baseline.length===13&&avgRange(recent)<avgRange(baseline)*0.72;
        breakout={state:"DANS_RANGE",direction:"NEUTRE",priorHigh,priorLow,compression};
        if (current.close>priorHigh+buffer) breakout={...breakout,state:"CONFIRMEE",direction:"HAUSSIER"};
        else if (current.close<priorLow-buffer) breakout={...breakout,state:"CONFIRMEE",direction:"BAISSIER"};
        else if (current.high>priorHigh+buffer&&current.close<=priorHigh) breakout={...breakout,state:"FAUSSE_CASSURE",direction:"BAISSIER"};
        else if (current.low<priorLow-buffer&&current.close>=priorLow) breakout={...breakout,state:"FAUSSE_CASSURE",direction:"HAUSSIER"};
        else if (compression) breakout={...breakout,state:"COMPRESSION",direction:"NEUTRE"};
      }
    }
    // Retest diagnostics: observed on completed M1 candles only.
    // These checks describe follow-through; they do not upgrade a breakout score.
    if (breakout.state==="CONFIRMEE") {
      const m1Bars=m1?.candles||[];
      const recentM1=m1Bars.slice(-3);
      const validM1=bar=>[bar?.open,bar?.high,bar?.low,bar?.close].every(finite)&&bar.high>=Math.max(bar.open,bar.close)&&bar.low<=Math.min(bar.open,bar.close)&&bar.high>=bar.low;
      const level=breakout.direction==="HAUSSIER"?breakout.priorHigh:breakout.priorLow;
      const retestAtr=ind(m5).atr14;
      const tolerance=finite(retestAtr)&&retestAtr>0?retestAtr*0.12:0;
      const closesHold=recentM1.length>=2&&recentM1.slice(-2).every(validM1)&&recentM1.slice(-2).every(bar=>breakout.direction==="HAUSSIER"?bar.close>level:bar.close<level);
      const touched=recentM1.some(validM1)&&recentM1.filter(validM1).some(bar=>breakout.direction==="HAUSSIER"
        ? bar.low<=level+tolerance&&bar.close>level
        : bar.high>=level-tolerance&&bar.close<level);
      // Only the latest completed M1 candle can classify the retest as failed.
      // An earlier adverse close followed by recovery is not a current failure.
      const latestM1=recentM1.at(-1);
      const failed=!!latestM1&&validM1(latestM1)&&(
        breakout.direction==="HAUSSIER"?latestM1.close<level-tolerance:latestM1.close>level+tolerance
      );
      const m15Alignment=m15?.trend?.direction===breakout.direction;
      breakout={...breakout,retest:{
        level:Number(level.toFixed(5)),
        status:failed?"ECHOUE":touched&&closesHold?"CONFIRME":"NON_OBSERVE",
        m1CandlesChecked:recentM1.filter(validM1).length,
        m1HoldsLevel:closesHold,
        m15Alignment:m15?m15Alignment:null,
        interpretation:failed?"Le prix a réintégré le niveau de cassure sur M1."
          :touched&&closesHold?"Retest observé et niveau tenu sur les clôtures M1."
          :"Retest M1 non confirmé; ne pas supposer que la cassure tient."
      }};
    }
    const score=breakout.state==="CONFIRMEE"?(breakout.direction==="HAUSSIER"?24:-24)
      :breakout.state==="FAUSSE_CASSURE"?(breakout.direction==="HAUSSIER"?16:-16):0;
    const evidence=breakout.state==="CONFIRMEE"
      ? ["Cassure confirmée par clôture M5 "+breakout.direction.toLowerCase()]
      : breakout.state==="FAUSSE_CASSURE"
        ? ["Fausse cassure M5, réintégration du range; biais opposé à la mèche"]
        : breakout.state==="COMPRESSION" ? ["Compression des amplitudes M5; attendre une clôture hors range"]
        : breakout.state==="DANS_RANGE" ? ["Clôture M5 maintenue dans le range précédent"] : ["Historique M5 insuffisant pour qualifier une cassure"];
    add("Breakout & fausses cassures",score,evidence,!!m5&&breakout.state!=="INDETERMINE");
  }
  // 9 Volatility regime — informs reliability, not direction
  {const a=m5, v=a?.volatility||{};const usable=!!a;const caution=["EXTREME","ACCELERATION"].includes(v.status);const compression=v.status==="CONTRACTION";add("Volatilité & ATR",0,[v.status?("M5 volatilité "+v.status):"Régime de volatilité absent",...(caution?["Risque de mèche et d'exécution"]:[]),...(compression?["Compression : attendre la sortie du range"]:[])],usable);}
  // 10 Bollinger / stochastic positioning
  {let s=0,e=[];if(m5){const x=ind(m5),b=x.bollinger||{},st=x.stochastic||{};if(finite(x.price)&&finite(b.lower)&&finite(b.upper)&&b.upper>b.lower){const p=(x.price-b.lower)/(b.upper-b.lower);if(p<.15){s+=10;e.push("Prix proche bande basse M5");}if(p>.85){s-=10;e.push("Prix proche bande haute M5");}}const k=st.k??st.percentK;if(finite(k)){if(k<20){s+=5;e.push("Stochastique en zone basse");}if(k>80){s-=5;e.push("Stochastique en zone haute");}}}add("Bandes & oscillateurs",s,e,!!m5);}
  // 11 Reversal evidence
  {let s=0,e=[];for(const [tf,a,w]of [["M1",m1,1],["M5",m5,2],["M15",m15,1]])if(a){const r=a.reversalSignals||{},st=a.structure||{};if(r.direction==="HAUSSIER"&&String(r.stage||"").includes("RETOURNEMENT")){s+=12*w;e.push(tf+" retournement haussier "+r.stage);}if(r.direction==="BAISSIER"&&String(r.stage||"").includes("RETOURNEMENT")){s-=12*w;e.push(tf+" retournement baissier "+r.stage);}if(st.bullishDivergence)s+=8*w;if(st.bearishDivergence)s-=8*w;}add("Détection retournement",s,e,!!m5);}
  // 12 Higher timeframe context
  {let s=0,e=[];for(const [tf,a,w]of [["M15",m15,1],["H1",h1,2],["H4",h4,2],["D1",d1,1]])if(a&&trend(a)){s+=trend(a)*10*w;e.push(tf+" contexte "+a.trend.direction.toLowerCase());}add("Contexte multi-timeframe",s,e,!!m15);}
  // 13 Event / execution guard
  {const age=quote?.quoteAgeSeconds;const spread=finite(quote?.ask)&&finite(quote?.bid)?quote.ask-quote.bid:null;const event=calendar?.riskLevel==="FENETRE_ANNONCE"&&!calendar?.stale;const ok=marketOpen===true&&finite(age)&&age<=60&&finite(spread)&&spread>=0&&!event;add("Macro, spread & fraîcheur",0,[marketOpen!==true?"Marché non confirmé":null,!finite(age)?"Âge de cotation absent":age>60?"Cotation périmée":null,!finite(spread)?"Spread indisponible":null,event?"Fenêtre d'annonce économique":null].filter(Boolean),!!m5&&ok);}

  const learningRows=Array.isArray(learningProfile?.agents)?learningProfile.agents:[];
  const appliedLearning=[];
  if (learningProfile?.available===true) {
    for (const agent of agents) {
      if (!agent.available || agent.name==="Volatilité & ATR" || agent.name==="Macro, spread & fraîcheur") continue;
      const learned=learningRows.find(row=>row.name===agent.name && Number(row.horizonMinutes)===15);
      if (!learned?.eligible || !finite(learned.weight)) continue;
      const originalScore=agent.score;
      agent.score=clamp(Math.round(originalScore*learned.weight),-100,100);
      agent.learning={horizonMinutes:15,evaluated:learned.evaluated,accuracy:learned.accuracy,
        weight:learned.weight,reliabilityLevel:learned.reliabilityLevel};
      appliedLearning.push({agent:agent.name,evaluated:learned.evaluated,accuracy:learned.accuracy,
        weight:learned.weight,originalScore,adjustedScore:agent.score});
    }
  }
  const directional=agents.filter(a=>a.available&&a.name!=="Volatilité & ATR"&&a.name!=="Macro, spread & fraîcheur");
  // Collapse overlapping agents into three evidence families before scoring.
  // Trend & régime and higher-timeframe context reuse the same trend fields;
  // RSI/MACD/DMI/Bollinger are related momentum/oscillator views; structure,
  // liquidity and reversal agents often reuse the same recent price action.
  const familyDefinitions = [
    { id:"CONTEXTE_TREND", names:["Trend & régime","Contexte multi-timeframe"] },
    { id:"MOMENTUM", names:["Momentum RSI","MACD & accélération","Pression DMI / ADX","Bandes & oscillateurs"] },
    { id:"STRUCTURE_LIQUIDITE", names:["Price action M5","Structure BOS / CHOCH","Liquidité & sweeps","Détection retournement","Breakout & fausses cassures"] }
  ];
  const familyVotes=familyDefinitions.map(family=>{
    const members=directional.filter(agent=>family.names.includes(agent.name));
    const score=members.length?Math.round(members.reduce((sum,agent)=>sum+agent.score,0)/members.length):0;
    return {family:family.id,score,agents:members.map(agent=>agent.name),availableAgents:members.length};
  }).filter(family=>family.availableAgents>0);
  const raw=familyVotes.reduce((sum,family)=>sum+family.score,0);
  const totalWeight=familyVotes.reduce((sum,family)=>sum+Math.abs(family.score),0);
  const bullish=familyVotes.filter(family=>family.score>0).length;
  const bearish=familyVotes.filter(family=>family.score<0).length;
  const activeFamilies=bullish+bearish;
  // Keep directional family agreement separate from score coherence.
  // Agreement answers "how many independent families point the same way?";
  // coherence answers "how concentrated are their score magnitudes?".
  const edge=totalWeight?Math.abs(raw)/totalWeight:0;
  const familyConsensus=activeFamilies?Math.max(bullish,bearish)/activeFamilies:0;
  const direction=raw>0?"HAUSSIER":raw<0?"BAISSIER":"NEUTRE";
  const guard=agents.find(a=>a.name==="Macro, spread & fraîcheur");
  const enough=!!m1&&!!m5&&!!m15&&directional.filter(a=>a.available).length>=7;
  const ready=enough&&marketOpen===true&&guard?.available===true;
  const status=!ready?"OBSERVATION_SEULEMENT":activeFamilies>=2&&edge>=.28&&Math.abs(raw)>=55?"BIAIS_DIRECTIONNEL":"PAS_D_AVANTAGE_NET";
  const last=m5?.candles?.at(-1),atr=ind(m5).atr14;
  const generatedAt=new Date(now).toISOString();
  const intervalMs=5*60_000;
  const liveReference=marketOpen===true&&finite(quote?.quoteAgeSeconds)&&quote.quoteAgeSeconds<=60;
  const lastOpenMs=finite(last?.time)?(last.time<1e12?last.time*1000:last.time):null;
  const alignmentOffsetMs=lastOpenMs===null?0:((lastOpenMs%intervalMs)+intervalMs)%intervalMs;
  const currentOpenMs=Math.floor((now-alignmentOffsetMs)/intervalMs)*intervalMs+alignmentOffsetMs;
  const currentCloseMs=currentOpenMs+intervalMs;
  const targetOpenMs=last&&lastOpenMs!==null&&liveReference?currentCloseMs:null;
  const targetCloseMs=targetOpenMs===null?null:targetOpenMs+intervalMs;
  // Continuous score-weighted close projection, never presented as a guaranteed target.
  const normalizedVote=totalWeight>0?clamp(raw/totalWeight,-1,1):0;
  const targetDirection=status==="BIAIS_DIRECTIONNEL"?direction:"NEUTRE";
  const targetDistance=status==="BIAIS_DIRECTIONNEL"&&finite(atr)&&atr>0?atr*0.5*normalizedVote:null;
  // Anchor the next-candle projection to the validated live spot, not to
  // the previous M5 close. The latter can be several points away during a
  // fast move and would make Oracle targets look detached from the displayed price.
  const projectionAnchor=liveReference&&finite(quote?.mid)?quote.mid:null;
  const targetPrice=finite(projectionAnchor)&&finite(targetDistance)?projectionAnchor+targetDistance:null;
  const targetBand=finite(targetPrice)&&finite(atr)?{low:targetPrice-atr*0.25,high:targetPrice+atr*0.25}:null;
  const projectionUnavailableReason = !liveReference
    ? "Cotation live absente, fermée ou trop ancienne : projection suspendue."
    : !finite(quote?.mid) || quote.mid <= 0
      ? "Prix spot live indisponible : projection suspendue."
      : !finite(atr) || atr <= 0
        ? "ATR(14) M5 indisponible ou invalide : amplitude non calculable."
        : status !== "BIAIS_DIRECTIONNEL"
          ? "Pas de biais directionnel suffisamment confirmé : consensus descriptif, cible non validée."
          : null;
  return {
    version:"m5-forecast-v1",horizon:"PROCHAINE_BOUGIE_M5",generatedAt,
    status,direction:status==="BIAIS_DIRECTIONNEL"?direction:"NEUTRE",
    evidenceScore:Math.round(clamp(50+raw/4,0,100)),directionalConsensus:Math.round(familyConsensus*100),directionalCoherence:Math.round(edge*100),directionalEdge:Math.round(edge*100),
    agentAgreement:{bullish,bearish,active:directional.filter(a=>a.available).length},
    familyConsensus:{active:activeFamilies,required:2,families:familyVotes,method:"Scores moyens par famille pour éviter le double comptage d'indicateurs corrélés."},
    scenarios:{bullishScore:Math.round(clamp(50+raw/4,0,100)),bearishScore:Math.round(clamp(50-raw/4,0,100)),neutralScore:Math.round((1-edge)*100)},
    reference:{liveSpot:finite(quote?.mid)?quote.mid:null,lastClosedM5:last?.close??null,lastClosedM5OpenTime:lastOpenMs,lastClosedM5CloseTime:lastOpenMs===null?null:lastOpenMs+intervalMs,atr14:finite(atr)?atr:null},
    targetCandle:{timeframe:"M5",openTime:targetOpenMs,closeTime:targetCloseMs,currentOpenTime:currentOpenMs,currentCloseTime:currentCloseMs,lastClosedOpenTime:lastOpenMs,lastClosedCloseTime:lastOpenMs===null?null:lastOpenMs+intervalMs,alignmentOffsetMs,status:targetOpenMs!==null?"PROCHAINE_BOUGIE_HORODATEE":"HORAIRE_INDISPONIBLE",basis:"Fenêtres alignées sur l’horodatage des bougies de la source, et non sur une supposition de fuseau horaire."},
    targetPrice:{direction:targetDirection,price:finite(targetPrice)?Number(targetPrice.toFixed(5)):null,range:targetBand?{low:Number(targetBand.low.toFixed(5)),high:Number(targetBand.high.toFixed(5))}:null,unavailableReason:projectionUnavailableReason,basis:"Projection centrale pondérée par le score directionnel des agents, amplitude plafonnée à ±0,5 × ATR(14) depuis le spot live validé ; fourchette ±0,25 × ATR. La dernière clôture M5 reste affichée comme référence historique. Si le biais est faible, la projection reste neutre. Ce n'est pas une prédiction calibrée ni une cible de liquidité."},
    learning:{status:appliedLearning.length?"ADAPTATION_ACTIVE":learningProfile?.available?"COLLECTE_INSUFFISANTE":"MEMOIRE_INDISPONIBLE",instrument:learningProfile?.instrument||null,method:"Pondération bornée des votes M5 selon la précision directionnelle historique à 15 min, uniquement après 30 évaluations par agent et par actif.",adjustments:appliedLearning},
    breakout,regimeTransition,agents,blockers:[...(!m1?["M1 indisponible"]:[]),...(!m5?["M5 indisponible"]:[]),...(!m15?["M15 indisponible"]:[]),...(marketOpen!==true?["Marché/cotation live non confirmé"]:[]),...(!guard?.available?["Contrôle spread/fraîcheur/annonce non validé"]:[])],
    disclaimer:"Scores heuristiques, pas des probabilités calibrées. Prévision observationnelle sur bougies clôturées. Aucun ordre réel."
  };
}
