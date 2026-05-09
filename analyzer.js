const { ethers } = require("ethers");
require("dotenv").config();

const MORPHO_ABI = [
    "function idToMarketParams(bytes32 id) view returns (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv)",
    "event Liquidate(bytes32 indexed id, address indexed caller, address indexed borrower, uint256 repaidAssets, uint256 repaidShares, uint256 seizedAssets, uint256 badDebtAssets, uint256 badDebtShares)"
];
const ERC20_ABI = [
    "function decimals() view returns (uint8)",
    "function symbol() view returns (string)"
];
const ORACLE_ABI = ["function price() view returns (uint256)"];

async function analyzeLiquidation(txHash){
    const provider = new ethers.JsonRpcProvider(process.env.RPC_URL);

    const receipt = await provider.getTransactionReceipt(txHash);
    if (!receipt) throw new Error("Transaction not found");

    const iface = new ethers.Interface(MORPHO_ABI);
    let parsedLog = null;
    for (const log of receipt.logs) {
        if (log.address.toLowerCase() === process.env.MORPHO_BLUE_ADDRESS.toLowerCase()) {
            try {
                const tempParsed = iface.parseLog(log);
                if (tempParsed && tempParsed.name === "Liquidate") {
                    parsedLog = tempParsed;
                    break; 
                }
            } catch (e) {
                continue;
            }
        }
    }

    if (!parsedLog) throw new Error("No Morpho Liquidation event found in this TX");
    
    const { id, repaidAssets, seizedAssets } = parsedLog.args;

    const morpho = new ethers.Contract(process.env.MORPHO_BLUE_ADDRESS, MORPHO_ABI, provider);
    const marketParams = await morpho.idToMarketParams(id, { blockTag: receipt.blockNumber });

    const loanToken = new ethers.Contract(marketParams.loanToken, ERC20_ABI, provider);
    const collatToken = new ethers.Contract(marketParams.collateralToken, ERC20_ABI, provider);

    const [loanDecimals, collatDecimals, loanSymbol, collatSymbol] = await Promise.all([
        loanToken.decimals({ blockTag: receipt.blockNumber }),
        collatToken.decimals({ blockTag: receipt.blockNumber }),
        loanToken.symbol({ blockTag: receipt.blockNumber }), 
        collatToken.symbol({ blockTag: receipt.blockNumber })
    ]);
    
    //STEP 3
    const oracle = new ethers.Contract(marketParams.oracle, ORACLE_ABI, provider);
    const price = await oracle.price({ blockTag: receipt.blockNumber });

    const priceScale = BigInt(10) ** BigInt(36);

    const seizedValueInLoan = (seizedAssets * price) / priceScale;
    const grossRevenue = seizedValueInLoan - repaidAssets; //Loan Token

    //STEP 4
    const block = await provider.getBlock(receipt.blockNumber);
    const gasUsed = receipt.gasUsed;

    const effectiveGasPrice = receipt.effectiveGasPrice || receipt.gasPrice;
    const baseFeePerGas = block.baseFeePerGas;

    const priorityFeePerGas = effectiveGasPrice - baseFeePerGas;
    const bribeCost = gasUsed * priorityFeePerGas;
    const totalCost = gasUsed * effectiveGasPrice;

    let netProfit = "N/A (Currency Mismatch)";
    let netMargin = "N/A";
    const isHypeMarket = loanSymbol.includes("HYPE");

    if (isHypeMarket) {
        const netProfitRaw = grossRevenue - totalCost;
        netProfit = `${ethers.formatUnits(netProfitRaw, loanDecimals)} ${loanSymbol}`;
        
        if (grossRevenue > 0n) {
            const margin = (Number(netProfitRaw) / Number(grossRevenue)) * 100;
            netMargin = `${margin.toFixed(2)}%`;
        }
    }

    return {
        txHash: txHash,
        repaid: `${ethers.formatUnits(repaidAssets, loanDecimals)} ${loanSymbol}`,
        seized: `${ethers.formatUnits(seizedAssets, collatDecimals)} ${collatSymbol}`,
        oraclePrice: (Number(price) / 1e36).toFixed(6),
        grossRevenue: `${ethers.formatUnits(grossRevenue, loanDecimals)} ${loanSymbol}`,
        bribeCost: `${ethers.formatUnits(bribeCost, 18)} HYPE`,
        netProfit: netProfit,
        netMargin: netMargin,
        blockNumber: receipt.blockNumber
    };
}

async function buildLiquidationDigest(txHash, chainId) {
    const provider = new ethers.JsonRpcProvider(process.env.RPC_URL);
    try {
        const network = await provider.getNetwork();
        const chainId = network.chainId.toString();

        const data = await analyzeLiquidation(txHash);

        const explorerBase = "https://explorer.hype.network"; 

        const lines = [
            `*🔔 Morpho Blue Liquidation*`,
            `----------------------------------`,
            `*Chain ID:* \`${chainId}\``,
            `*Market:* \`${data.market}\``,
            `*Block:* \`${data.blockNumber}\``,
            `*Tx:* \`${txHash.slice(0, 18)}...\``,
            ``,
            `*💰 Financials:*`,
            `• *Repaid:* \`${data.repaid}\``,
            `• *Seized:* \`${data.seized}\``,
            `• *Oracle:* \`${data.oraclePrice} LOAN/COLLAT\``,
            ``,
            `*📊 Profit Analysis:*`,
            `• *Gross Rev:* \`${data.grossRevenue}\``,
            `• *Bribe/Fee:* \`${data.bribeCost}\``,
            `• *Net Profit:* *${data.netProfit}*`,
            `• *Net Margin:* *${data.netMargin}*`,
            `----------------------------------`
        ];

        return lines.join('\n');
    } catch (error) {
        return `❌ *Analysis Error:* ${error.message}`;
    }
}

module.exports = { 
    analyzeLiquidation, 
    buildLiquidationDigest 
};