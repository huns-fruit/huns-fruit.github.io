export async function runPurchaseWait({rpc,sendNotification}, mode) {
  if (mode !== "dry-run" && mode !== "live") throw new Error("Invalid purchase-wait push mode");
  const jobs = await rpc("purchase_wait_push_claim",{});
  return Promise.all(jobs.map(async ({id,endpoint,keys}) => {
    let result = "dry_run";
    if (mode === "live") {
      try {
        await sendNotification({endpoint,keys},JSON.stringify({
          title:"구매 대기 신청 안내",
          body:"신청한 상품의 판매 정보를 확인할 수 있어요.",
          url:"/#purchase-wait/" + id,
          tag:"hoonie-purchase-wait-" + id
        }),{TTL:1800,urgency:"normal"});
        result = "sent";
      } catch (error) {
        // A transport timeout may follow acceptance. Keep it for review and avoid resending.
        result = error.statusCode === 429 ? "retry"
          : [400,401,403,404,410,413].includes(error.statusCode) ? "rejected" : "delivery_unknown";
      }
    }
    await rpc("purchase_wait_push_finish",{p_id:id,p_result:result});
    return {id,result};
  }));
}
