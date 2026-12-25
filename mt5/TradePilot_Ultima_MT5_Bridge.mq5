//+------------------------------------------------------------------+
//| TradePilot Bridge - Ultima Markets MT5 Standard (READ ONLY)       |
//| Streams XAUUSD bid/ask and closed OHLC bars to the TradePilot API. |
//| This EA NEVER places, modifies or closes trading orders.          |
//+------------------------------------------------------------------+
#property strict
#property version   "1.00"
#property description "Read-only Ultima Markets MT5 price bridge for TradePilot"

input string IngestUrl = "https://tradepilot-ai.williampaurent.workers.dev/api/mt5/ingest";
input string BridgeSecret = "PASTE_THE_MT5_BRIDGE_SECRET_HERE";
input int    SendEverySeconds = 2;
input int    BarsPerTimeframe = 100;
input int    HttpTimeoutMs = 5000;

string TfName(const ENUM_TIMEFRAMES tf)
{
   switch(tf)
   {
      case PERIOD_M1:  return "M1";
      case PERIOD_M5:  return "M5";
      case PERIOD_M15: return "M15";
      case PERIOD_H1:  return "H1";
      case PERIOD_H4:  return "H4";
      case PERIOD_D1:  return "D1";
   }
   return "";
}

string BuildBars(const ENUM_TIMEFRAMES tf)
{
   MqlRates rates[];
   ArraySetAsSeries(rates, false);
   int copied = CopyRates(_Symbol, tf, 1, BarsPerTimeframe, rates);
   if(copied <= 0) return "[]";

   string out = "[";
   for(int i=0; i<copied; i++)
   {
      if(i > 0) out += ",";
      long epochMs = (long)rates[i].time * 1000;
      out += StringFormat(
         "{\"time\":%I64d,\"open\":%s,\"high\":%s,\"low\":%s,\"close\":%s,\"volume\":%I64d}",
         epochMs,
         DoubleToString(rates[i].open, _Digits),
         DoubleToString(rates[i].high, _Digits),
         DoubleToString(rates[i].low, _Digits),
         DoubleToString(rates[i].close, _Digits),
         (long)rates[i].tick_volume
      );
   }
   out += "]";
   return out;
}

void SendSnapshot()
{
   if(StringFind(_Symbol, "XAUUSD") != 0)
   {
      Comment("TradePilot Bridge: attache cet EA au graphique XAUUSD Ultima Markets.");
      return;
   }
   if(StringLen(BridgeSecret) < 32 || BridgeSecret == "PASTE_THE_MT5_BRIDGE_SECRET_HERE")
   {
      Comment("TradePilot Bridge: configure la clé secrète dans les paramètres de l'EA.");
      return;
   }

   MqlTick tick;
   if(!SymbolInfoTick(_Symbol, tick) || tick.bid <= 0 || tick.ask < tick.bid)
   {
      Comment("TradePilot Bridge: cotation MT5 indisponible.");
      return;
   }

   long timestampMs = tick.time_msc;
   if(timestampMs <= 0) timestampMs = (long)TimeTradeServer() * 1000;

   string candles = "{";
   candles += "\"M1\":"  + BuildBars(PERIOD_M1);
   candles += ",\"M5\":"  + BuildBars(PERIOD_M5);
   candles += ",\"M15\":" + BuildBars(PERIOD_M15);
   candles += ",\"H1\":"  + BuildBars(PERIOD_H1);
   candles += ",\"H4\":"  + BuildBars(PERIOD_H4);
   candles += ",\"D1\":"  + BuildBars(PERIOD_D1);
   candles += "}";

   string body = StringFormat(
      "{\"symbol\":\"%s\",\"timestamp\":%I64d,\"serverTime\":\"%s\",\"bid\":%s,\"ask\":%s,\"digits\":%d,\"point\":%s,\"candles\":%s}",
      _Symbol,
      timestampMs,
      TimeToString(TimeTradeServer(), TIME_DATE|TIME_SECONDS),
      DoubleToString(tick.bid, _Digits),
      DoubleToString(tick.ask, _Digits),
      _Digits,
      DoubleToString(_Point, _Digits),
      candles
   );

   char data[];
   int bytes = StringToCharArray(body, data, 0, WHOLE_ARRAY, CP_UTF8);
   if(bytes > 0) ArrayResize(data, bytes - 1);

   char result[];
   string resultHeaders;
   string headers = "Content-Type: application/json\r\nX-TradePilot-Bridge-Key: " + BridgeSecret + "\r\n";
   ResetLastError();
   int status = WebRequest("POST", IngestUrl, headers, HttpTimeoutMs, data, result, resultHeaders);

   if(status == 202)
   {
      Comment("TradePilot Bridge CONNECTE | ", _Symbol,
              "\nBid: ", DoubleToString(tick.bid, _Digits),
              " | Ask: ", DoubleToString(tick.ask, _Digits),
              "\nSource: Ultima Markets MT5 Standard | Lecture seule");
   }
   else
   {
      int err = GetLastError();
      Comment("TradePilot Bridge: envoi indisponible. HTTP=", status,
              " | MT5 error=", err,
              "\nVerifie l'URL autorisee dans Outils > Options > Expert Advisors.");
      Print("TradePilot Bridge HTTP status=", status, " error=", err,
            " response=", CharArrayToString(result));
   }
}

int OnInit()
{
   if(StringFind(_Symbol, "XAUUSD") != 0)
   {
      Print("TradePilot Bridge: attache l'EA sur le graphique XAUUSD.");
      return INIT_FAILED;
   }
   EventSetTimer(MathMax(1, SendEverySeconds));
   SendSnapshot();
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   EventKillTimer();
   Comment("");
}

void OnTimer()
{
   SendSnapshot();
}
