import { Client, type DelegateSet, Wallet } from 'xrpl';
import { env } from '../../config/env';
import { getNetworkUrl } from '../../config/network';
import { getDelegatedPermissions } from '../../lib/getDelegatedPermissions';
import { logExplorerUrl } from '../../lib/logger';
import { validateTransactionResult } from '../../lib/validateTransaction';

/**
 * DelegateSet（Permissionsが空）: Issuer（委任者）がUser（代理人）への委任をすべて取り消す
 *
 * Permissionsを空配列にすると、Delegateエントリが削除され、所有者準備金も解放されます。
 * 委任が存在しない状態で実行すると tecNO_ENTRY になります。
 */
export async function delegateRevoke(): Promise<boolean> {
  // ネットワーク設定
  const network = getNetworkUrl();
  const client = new Client(network.ws);

  try {
    // ウォレット作成
    const issuer = Wallet.fromSeed(env.ISUEER_SEED); // 委任者
    const user = Wallet.fromSeed(env.USER_SEED); // 代理人

    // XRPLネットワークに接続
    await client.connect();

    console.log('🔓 委任をすべて取り消します...');
    console.log(`委任者（Issuer）: ${issuer.address}`);
    console.log(`代理人（User）: ${user.address}`);

    const tx: DelegateSet = {
      TransactionType: 'DelegateSet',
      Account: issuer.address,
      Authorize: user.address,
      Permissions: [], // 空配列 = すべての権限を取り消し
    };

    // トランザクションの自動入力（手数料、シーケンス番号など）
    const prepared = await client.autofill(tx);

    // 委任者が署名
    const signed = issuer.sign(prepared);

    // トランザクションを送信して結果を待機
    const result = await client.submitAndWait(signed.tx_blob);

    // トランザクション結果を確認（tesSUCCESS以外はエラーをスロー）
    validateTransactionResult(result);

    console.log('✅ 委任の取り消しが完了しました');

    // Delegateエントリが削除されたことを確認
    const permissions = await getDelegatedPermissions(
      client,
      issuer.address,
      user.address,
    );
    if (permissions.length === 0) {
      console.log('📋 Delegateエントリは削除されています');
    } else {
      console.log(
        `⚠️ Delegateエントリがまだ存在しています: [${permissions.join(', ')}]`,
      );
    }

    // エクスプローラーで確認できるURLを表示
    logExplorerUrl(result.result.hash);

    return true;
  } catch (error) {
    console.error('❌ エラーが発生しました:', error);

    // よくあるエラーメッセージの説明
    if (error instanceof Error) {
      if (error.message.includes('tecNO_ENTRY')) {
        console.error(
          '💡 ヒント: 取り消す委任が存在しません。先に delegateSet.ts を実行してください',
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
  delegateRevoke().then((success) => {
    if (!success) {
      process.exit(1);
    }
  });
}
