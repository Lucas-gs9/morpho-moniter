const { ethers } = require("ethers");
require("dotenv").config();
const { buildLiquidationDigest } = require("./analyzer");

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function testHistory() {
    const provider = new ethers.JsonRpcProvider(process.env.RPC_URL);

    const latestBlock = await provider.getBlockNumber();
    const CHUNK_SIZE = 10; 
    const totalBlocksToSearch = 50; 
    
    let toBlock = 33036550;
    let fromBlock = toBlock - totalBlocksToSearch;

    console.log(`🚀 开始回测历史清算事件...`);
    console.log(`范围: ${fromBlock} 到 ${toBlock} (总计 ${totalBlocksToSearch} 个区块)`);

    const liquidateTopic = ethers.id("Liquidate(bytes32,address,address,uint256,uint256,uint256,uint256,uint256)");
    let allLogs = [];

    for (let start = fromBlock; start < toBlock; start += CHUNK_SIZE) {
        const end = Math.min(start + CHUNK_SIZE - 1, toBlock);
        
        let success = false;
        let retryCount = 0;

        while (!success && retryCount < 3) {
            try {
                console.log(`📡 正在抓取区块: ${start} -> ${end}...`);
                const logs = await provider.getLogs({
                    address: process.env.MORPHO_BLUE_ADDRESS,
                    fromBlock: start,
                    toBlock: end,
                    topics: [liquidateTopic]
                });
                
                allLogs = allLogs.concat(logs);
                success = true;

                await sleep(1500); 

            } catch (error) {
                retryCount++;
                if (error.message.includes("rate limited") || error.code === -32005) {
                    console.log(`⚠️ 被限速了，正在进行第 ${retryCount} 次重试，休息 5 秒...`);
                    await sleep(5000);
                } else {
                    console.error(`❌ 抓取失败: ${error.message}`);
                    break; 
                }
            }
        }
    }

    console.log(`\n✅ 抓取完成！共发现 ${allLogs.length} 条清算日志。`);

    const uniqueTxs = [];
    const seenHashes = new Set();

    for (const log of allLogs) {
        if (!seenHashes.has(log.transactionHash)) {
            seenHashes.add(log.transactionHash);
            uniqueTxs.push({
                hash: log.transactionHash,
                blockNumber: log.blockNumber,
                transactionIndex: log.transactionIndex
            });
        }
    }

    uniqueTxs.sort((a, b) => a.blockNumber - b.blockNumber || a.transactionIndex - b.transactionIndex);

    console.log(`\n开始生成分析报告 (共 ${uniqueTxs.length} 笔交易)...\n`);

    for (const tx of uniqueTxs) {
        try {
            const digest = await buildLiquidationDigest(tx.hash);
            console.log("==========================================");
            console.log(digest);
            console.log("==========================================\n");
            
            await sleep(1000);
        } catch (err) {
            console.error(`❌ 分析交易 ${tx.hash} 失败:`, err.message);
        }
    }
    
    console.log("🏁 回测结束。");
}

testHistory().catch(err => {
    console.error("💥 程序崩溃:", err);
});