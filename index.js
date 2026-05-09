const { buildLiquidationDigest } = require("./analyzer");

async function main() {
    const txHash = "0xd0914ffca28b8770dd0282c2ac53fbda8fc3abad26401ee60637e980caeae61b";
    
    const digest = await buildLiquidationDigest(txHash);
    
    console.log(digest);
}

main().catch(console.error);