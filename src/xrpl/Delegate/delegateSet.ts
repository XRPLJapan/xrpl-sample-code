import { Client, type DelegateSet, Wallet } from 'xrpl';
import { env } from '../../config/env';
import { getNetworkUrl } from '../../config/network';
import { logExplorerUrl } from '../../lib/logger';
import { validateTransactionResult } from '../../lib/validateTransaction';

/**
 * DelegateSet: Issuer（委任者）がUser（代理人）に権限を委任する
 *
 * 委任する権限:
 * - Payment: トランザクションタイプ単位の権限（Issuerの代わりに送金できる）
 * - AccountDomainSet: 粒度の細かい権限（AccountSetのうちDomainの設定だけを許可）
 */
export async function delegateSet(): Promise<boolean> {
  // ネットワーク設定
  const network = getNetworkUrl();
  const client = new Client(network.ws);

  try {
    // ウォレット作成
    const issuer = Wallet.fromSeed(env.ISUEER_SEED); // 委任者（権限を与える側）
    const user = Wallet.fromSeed(env.USER_SEED); // 代理人（権限を受け取る側）

    // XRPLネットワークに接続
    await client.connect();

    console.log('🔐 権限を委任します...');
    console.log(`委任者（Issuer）: ${issuer.address}`);
    console.log(`代理人（User）: ${user.address}`);

    // DelegateSetトランザクションの準備
    const tx: DelegateSet = {
      TransactionType: 'DelegateSet',
      Account: issuer.address, // 委任者
      Authorize: user.address, // 代理人
      // 委任する権限のリスト（最大10件）
      // 既存の委任がある場合は、このリストで丸ごと置き換えられます（記載のない権限は取り消し）
      Permissions: [
        { Permission: { PermissionValue: 'Payment' } },
        { Permission: { PermissionValue: 'AccountDomainSet' } },
      ],
    };

    // トランザクションの自動入力（手数料、シーケンス番号など）
    const prepared = await client.autofill(tx);

    // 委任者が署名
    const signed = issuer.sign(prepared);

    // トランザクションを送信して結果を待機
    const result = await client.submitAndWait(signed.tx_blob);

    // トランザクション結果を確認（tesSUCCESS以外はエラーをスロー）
    validateTransactionResult(result);

    console.log('✅ 権限の委任が完了しました');

    // レジャー上のDelegateエントリを確認
    const delegateEntry = await client.request({
      command: 'ledger_entry',
      delegate: {
        account: issuer.address,
        authorize: user.address,
      },
      ledger_index: 'validated',
    });

    const node = delegateEntry.result.node as {
      Permissions?: { Permission: { PermissionValue: string } }[];
    };
    console.log('\n📋 委任されている権限:');
    for (const p of node.Permissions ?? []) {
      console.log(`  - ${p.Permission.PermissionValue}`);
    }

    // エクスプローラーで確認できるURLを表示
    logExplorerUrl(result.result.hash);

    return true;
  } catch (error) {
    console.error('❌ エラーが発生しました:', error);

    // よくあるエラーメッセージの説明
    if (error instanceof Error) {
      if (error.message.includes('tecNO_TARGET')) {
        console.error(
          '💡 ヒント: Authorizeで指定した代理人のアカウントがレジャーに存在しません',
        );
      } else if (error.message.includes('temARRAY_TOO_LARGE')) {
        console.error('💡 ヒント: Permissionsは最大10件までです');
      } else if (error.message.includes('temMALFORMED')) {
        console.error(
          '💡 ヒント: 自分自身への委任、権限の重複、委任できない権限（AccountSet、SetRegularKeyなど）が含まれていないか確認してください',
        );
      } else if (error.message.includes('tecINSUFFICIENT_RESERVE')) {
        console.error(
          '💡 ヒント: Delegateエントリ用の所有者準備金が不足しています',
        );
      } else if (error.message.includes('temDISABLED')) {
        console.error(
          '💡 ヒント: PermissionDelegationV1_1 Amendmentが有効になっていません',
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
  delegateSet().then((success) => {
    if (!success) {
      process.exit(1);
    }
  });
}
