import { Client, dropsToXrp, type Payment, Wallet, xrpToDrops } from 'xrpl';
import { env } from '../../config/env';
import { getNetworkUrl } from '../../config/network';
import { getDelegatedPermissions } from '../../lib/getDelegatedPermissions';
import { logExplorerUrl } from '../../lib/logger';
import { validateTransactionResult } from '../../lib/validateTransaction';

/**
 * 委任された権限（Payment）を使って、User（代理人）がIssuer（委任者）の代わりに送金する
 *
 * 事前に delegateSet.ts を実行して、Payment 権限を委任しておく必要があります。
 *
 * ポイント:
 * - Account: 委任者（送金元。XRPは委任者の残高から引かれる）
 * - Delegate: 代理人（署名し、手数料を支払う）
 * - Sequence: 委任者のSequenceが使われる（代理人のSequenceは進まない）
 *
 * ⚠️ Payment権限を委任すると、代理人は委任者の資産を任意の宛先に送金できます。
 *    信頼できる相手にだけ、必要最小限の権限を委任してください。
 */
export async function delegatedPayment(): Promise<boolean> {
  // ネットワーク設定
  const network = getNetworkUrl();
  const client = new Client(network.ws);

  try {
    // ウォレット作成
    const issuer = Wallet.fromSeed(env.ISSUER_SEED); // 委任者
    const user = Wallet.fromSeed(env.USER_SEED); // 代理人

    // XRPLネットワークに接続
    await client.connect();

    const issuerBalanceBefore = await client.getXrpBalance(issuer.address);
    const userBalanceBefore = await client.getXrpBalance(user.address);

    console.log('💸 代理人がIssuerの代わりに送金します...');
    console.log(`委任者（送金元）: ${issuer.address}`);
    console.log(`代理人（署名者）: ${user.address}`);

    // 送信前に権限を確認する
    // 権限不足のまま送信すると terNO_DELEGATE_PERMISSION となり、
    // レジャーに記録されないため LastLedgerSequence を過ぎるまで結果が確定しない
    const permissions = await getDelegatedPermissions(
      client,
      issuer.address,
      user.address,
    );
    if (!permissions.includes('Payment')) {
      console.error('❌ Payment権限が委任されていません');
      console.error(
        `💡 ヒント: 現在の権限: [${permissions.join(', ')}]。先に delegateSet.ts を実行してください`,
      );
      return false;
    }

    // 委任者の口座から代理人自身へ 1 XRP を送金する例
    const tx: Payment = {
      TransactionType: 'Payment',
      Account: issuer.address, // 委任者（送金元）
      Delegate: user.address, // 代理人
      Destination: user.address,
      Amount: xrpToDrops('1'),
    };

    // トランザクションの自動入力（手数料、シーケンス番号など）
    const prepared = await client.autofill(tx);

    // 委任者ではなく代理人が署名
    const signed = user.sign(prepared);

    // トランザクションを送信して結果を待機
    const result = await client.submitAndWait(signed.tx_blob);

    // トランザクション結果を確認（tesSUCCESS以外はエラーをスロー）
    validateTransactionResult(result);

    console.log('✅ 代理送金が完了しました');

    const issuerBalanceAfter = await client.getXrpBalance(issuer.address);
    const userBalanceAfter = await client.getXrpBalance(user.address);
    console.log('\n💰 残高の変化:');
    console.log(
      `  委任者: ${issuerBalanceBefore} → ${issuerBalanceAfter} XRP（送金額 1 XRP のみ減少）`,
    );
    console.log(
      `  代理人: ${userBalanceBefore} → ${userBalanceAfter} XRP（1 XRP 受け取り、手数料 ${dropsToXrp(prepared.Fee ?? '0')} XRP を負担）`,
    );

    // エクスプローラーで確認できるURLを表示
    logExplorerUrl(result.result.hash);

    return true;
  } catch (error) {
    console.error('❌ エラーが発生しました:', error);

    // よくあるエラーメッセージの説明
    if (error instanceof Error) {
      if (
        error.message.includes('tecNO_DELEGATE_PERMISSION') ||
        error.message.includes('terNO_DELEGATE_PERMISSION')
      ) {
        console.error(
          '💡 ヒント: Payment権限が委任されていません。先に delegateSet.ts を実行してください',
        );
      } else if (error.message.includes('tefBAD_AUTH')) {
        console.error(
          '💡 ヒント: Delegateで指定した代理人の鍵で署名してください（委任者の鍵では署名できません）',
        );
      }
    }

    return false;
  } finally {
    // 接続を終了
    await client.disconnect();
  }
}

// スクリプトが直接実行された場合の処理
if (import.meta.url === `file://${process.argv[1]}`) {
  delegatedPayment().then((success) => {
    if (!success) {
      process.exit(1);
    }
  });
}
