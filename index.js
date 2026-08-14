const axios = require("axios");
const WebSocket = require("ws");

const REST = "https://api.binance.com";
const WS = "wss://stream.binance.com:9443/stream";

const MAX_SYMBOLS = 100;       
const MIN_24H_VOLUME = 1_000_000;
const REFRESH_MS = 60_000;

// coin info
const coins = new Map();

// ----------------------------------------------------
// Binance: get symbol usdt
// ----------------------------------------------------

async function getSymbols() {
  const { data } = await axios.get(
    `${REST}/api/v3/exchangeInfo`,
    { timeout: 15000 }
  );

  return data.symbols
    .filter(
      x =>
        x.status === "TRADING" &&
        x.quoteAsset === "USDT" &&
        x.isSpotTradingAllowed === true
    )
    .map(x => x.symbol);
}

// ----------------------------------------------------
// Binance: 22 vol
// ----------------------------------------------------

async function get24hStats() {
  const { data } = await axios.get(
    `${REST}/api/v3/ticker/24hr`,
    { timeout: 15000 }
  );

  return data.filter(
    x =>
      x.symbol.endsWith("USDT") &&
      Number(x.quoteVolume) >= MIN_24H_VOLUME
  );
}

// ----------------------------------------------------
//init
// ----------------------------------------------------

async function initialize() {
  console.log("Loading Binance markets...");

  const symbols = await getSymbols();

  const stats = await get24hStats();

  // بر اساس حجم 24 ساعته
  const sorted = stats
    .sort(
      (a, b) =>
        Number(b.quoteVolume) -
        Number(a.quoteVolume)
    )
    .slice(0, MAX_SYMBOLS);

  for (const item of sorted) {
    coins.set(item.symbol, {
      symbol: item.symbol,

      price: Number(item.lastPrice),

      volume24h: Number(item.quoteVolume),

      trades24h: Number(item.count),

      buyVolume: 0,
      sellVolume: 0,

      buyTrades: 0,
      sellTrades: 0,

      firstPrice: Number(item.lastPrice),

      high24h: Number(item.highPrice),
      low24h: Number(item.lowPrice),

      updated: Date.now(),
    });
  }

  console.log(
    `Loaded ${coins.size} Binance USDT pairs.`
  );

  printTop24h();
}

// ----------------------------------------------------
// WebSocket
// ----------------------------------------------------

function connectWebSocket() {
  const symbols = [...coins.keys()];

  // Binance برای stream ترکیبی lowercase می‌خواهد
  const streams = symbols
    .map(
      s =>
        `${s.toLowerCase()}@aggTrade`
    )
    .join("/");

  const url =
    `${WS}?streams=${streams}`;

  console.log(
    `Connecting WebSocket for ${symbols.length} symbols...`
  );

  const ws = new WebSocket(url);

  ws.on("open", () => {
    console.log("🟢 Binance WebSocket connected");
  });

  ws.on("message", raw => {
    try {
      const packet =
        JSON.parse(raw.toString());

      const trade = packet.data;

      if (!trade) return;

      const symbol = trade.s;

      const coin = coins.get(symbol);

      if (!coin) return;

      const price = Number(trade.p);
      const quantity = Number(trade.q);

      const usd =
        price * quantity;


      if (trade.m === false) {
        coin.buyVolume += usd;
        coin.buyTrades++;
      } else {
        coin.sellVolume += usd;
        coin.sellTrades++;
      }

      coin.price = price;
      coin.updated = Date.now();

    } catch (err) {
      console.error(
        "WebSocket parse error:",
        err.message
      );
    }
  });

  ws.on("close", () => {
    console.log(
      "🔴 WebSocket disconnected. Reconnecting..."
    );

    setTimeout(
      connectWebSocket,
      3000
    );
  });

  ws.on("error", err => {
    console.error(
      "WebSocket error:",
      err.message
    );
  });
}

// ----------------------------------------------------
// analyze
// ----------------------------------------------------

function analyze(coin) {
  const total =
    coin.buyVolume +
    coin.sellVolume;

  if (total <= 0) {
    return {
      ...coin,
      buyPercent: 0,
      netFlow: 0,
      flowRatio: 0,
      signal: "WAIT",
    };
  }

  const buyPercent =
    (coin.buyVolume / total) * 100;

  const netFlow =
    coin.buyVolume -
    coin.sellVolume;

  const flowRatio =
    Math.abs(netFlow) / total;

  let signal = "🟡 NEUTRAL";

  if (
    buyPercent >= 65 &&
    flowRatio >= 0.25
  ) {
    signal = "🟢 STRONG BUY";
  } else if (
    buyPercent >= 55
  ) {
    signal = "🟢 BUY PRESSURE";
  } else if (
    buyPercent <= 35 &&
    flowRatio >= 0.25
  ) {
    signal = "🔴 STRONG SELL";
  } else if (
    buyPercent <= 45
  ) {
    signal = "🔴 SELL PRESSURE";
  }

  return {
    ...coin,
    buyPercent,
    netFlow,
    flowRatio,
    signal,
  };
}

// ----------------------------------------------------
// format moeny
// ----------------------------------------------------

function money(n) {
  n = Number(n);

  const abs = Math.abs(n);

  if (abs >= 1e9)
    return `$${(n / 1e9).toFixed(2)}B`;

  if (abs >= 1e6)
    return `$${(n / 1e6).toFixed(2)}M`;

  if (abs >= 1e3)
    return `$${(n / 1e3).toFixed(2)}K`;

  return `$${n.toFixed(0)}`;
}

// ----------------------------------------------------
// print Top Flow
// ----------------------------------------------------

function printFlow() {
  const results = [...coins.values()]
    .map(analyze)
    .filter(
      x =>
        x.buyVolume +
        x.sellVolume > 10_000
    );

  results.sort(
    (a, b) =>
      b.netFlow - a.netFlow
  );

  console.clear();

  console.log(
    "======================================================================"
  );

  console.log(
    "                 BINANCE MONEY FLOW SCANNER"
  );

  console.log(
    "======================================================================"
  );

  console.log(
    "COIN".padEnd(10) +
    "BUY".padStart(13) +
    "SELL".padStart(13) +
    "NET".padStart(13) +
    "BUY %".padStart(9) +
    "SIGNAL"
  );

  console.log(
    "-".repeat(75)
  );

  results
    .slice(0, 30)
    .forEach(x => {

      console.log(
        x.symbol.replace("USDT", "").padEnd(10) +

        money(x.buyVolume)
          .padStart(13) +

        money(x.sellVolume)
          .padStart(13) +

        money(x.netFlow)
          .padStart(13) +

        `${x.buyPercent.toFixed(1)}%`
          .padStart(9) +

        `  ${x.signal}`
      );
    });

  console.log(
    "\nUpdated:",
    new Date().toLocaleTimeString()
  );
}

// ----------------------------------------------------
// Top volume
// ----------------------------------------------------

function printTop24h() {

  const results =
    [...coins.values()]
      .sort(
        (a, b) =>
          b.volume24h -
          a.volume24h
      )
      .slice(0, 20);

  console.log(
    "\n🔥 TOP BINANCE VOLUME 24H\n"
  );

  results.forEach(
    (x, i) => {

      console.log(
        `${String(i + 1).padStart(2)}. ` +
        `${x.symbol.padEnd(12)} ` +
        money(x.volume24h)
      );
    }
  );
}

// ----------------------------------------------------
// Start
// ----------------------------------------------------

async function main() {

  try {

    await initialize();

    connectWebSocket();

    setInterval(
      printFlow,
      REFRESH_MS
    );

    setInterval(
      printTop24h,
      5 * 60 * 1000
    );

  } catch (err) {

    console.error(
      "Fatal error:",
      err.response?.data ||
      err.message
    );

    process.exit(1);
  }
}

main();