const { ethers } = require("ethers");
const { Telegraf } = require("telegraf");
require("dotenv").config();
const { buildLiquidationDigest } = require("./analyzer");

const provider = new ethers.WebSocketProvider(process.env.WSS_URL); 
const bot = new Telegraf(process.env.TG_BOT_TOKEN);
const CHAT_ID = process.env.TG_CHAT_ID;

let messageQueue = [];
const INTERVAL = 1000;
setInterval(async () => {
    if (messageQueue.length > 0) {
        const msg = messageQueue.shift(); 
        try {
            await bot.telegram.sendMessage(CHAT_ID, msg, { parse_mode: "Markdown" });
        } catch (err) {
            console.error("TG Send Error:", err.description);
            if (err.code === 429) {
                messageQueue.unshift(msg);
            }
        }
    }
}, INTERVAL);

async function watchLiquidations() {
    console.log("🚀 Monitoring Morpho Blue Liquidations on Hype Network...");

    const filter = {
        address: process.env.MORPHO_BLUE_ADDRESS,
        topics: [
            ethers.id("Liquidate(bytes32,address,address,uint256,uint256,uint256,uint256,uint256)")
        ]
    };

    provider.on(filter, async (log) => {
        try {
            console.log(`✨ New Liquidation detected! TX: ${log.transactionHash}`);
            
            const digest = await buildLiquidationDigest(log.transactionHash);
            
            messageQueue.push(digest);
            
        } catch (error) {
            console.error("Analysis failed:", error.message);
        }
    });
}

bot.launch();
watchLiquidations();

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));