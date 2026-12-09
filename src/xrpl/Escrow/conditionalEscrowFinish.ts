// @ts-expect-error - five-bells-condition has no type definitions
import * as cc from 'five-bells-condition';
import type { EscrowFinish, Transaction, TxResponse } from 'xrpl';
import {
  Client,
  dropsToXrp,
  isoTimeToRippleTime,
  rippleTimeToISOTime,
  Wallet,
} from 'xrpl';
import { env } from '../../config/env';
import { getNetworkUrl } from '../../config/network';
import { findLatestEscrow } from '../../lib/findLatestEscrow';
import { logExplorerUrl } from '../../lib/logger';
import { validateTransactionResult } from '../../lib/validateTransaction';

/**
 * 条件付きXRPエスクローを完了するスクリプト
 *
 * このスクリプトは暗号条件（PREIMAGE-SHA-256）を使用した条件付きエスクローを完了します：
 * 1. エスクロー作成時に生成されたFulfillmentを提供
 * 2. FinishAfter時間が経過していることを確認
 * 3. 正しいFulfillmentでエスクローを完了
 * 4. 受取人にXRPが送信される
 *
 * 使い方: conditionalEscrowCreate.ts の実行時に表示された Preimage を引数に渡します
 *   npx tsx src/xrpl/Escrow/conditionalEscrowFinish.ts <PREIMAGE>
 */

async function finishConditionalEscrow(): Promise<boolean> {
  // 引数からPreimage（32バイト = 16進数64文字）を受け取る
  // 不正な値のまま送信すると、手数料を払ったうえで tecCRYPTOCONDITION_ERROR になるため、送信前に検証する
  const preimageHex = process.argv[2];
  if (!preimageHex || !/^[0-9A-Fa-f]{64}$/.test(preimageHex)) {
    console.error(
      '❌ Preimageを引数に指定してください（conditionalEscrowCreate.ts の実行時に表示された16進数64文字の値）',
    );
    console.error(
      '   例: npx tsx src/xrpl/Escrow/conditionalEscrowFinish.ts 0123...ABCD',
    );
    return false;
  }

  // ネットワーク接続
  const network = getNetworkUrl();
  const client = new Client(network.ws);

  try {
    await client.connect();
    console.log('🚀 XRP Ledgerに接続しました');

    // ウォレットの初期化
    const sender = Wallet.fromSeed(env.USER_SEED);
    const recipient = Wallet.fromSeed(env.ISSUER_SEED);

    console.log(`📤 送信者: ${sender.address}`);
    console.log(`📥 受取人: ${recipient.address}`);

    // エスクローオブジェクトは作成者（送信者）のアカウントに保存される
    // 種類（XRP / 条件付き / トークン）で絞り込み、最も新しいエスクローを取得
    const latestEscrow = await findLatestEscrow(
      client,
      sender.address,
      'conditional',
    );

    if (!latestEscrow) {
      console.log('❌ 完了可能な条件付きエスクローが見つかりません');
      console.log(
        '💡 エスクローが存在するか、FinishAfter時間が経過しているか確認してください',
      );
      return false;
    }
    const escrowId = latestEscrow.index;

    console.log(`📋 エスクローID: ${escrowId}`);
    console.log(`💰 金額: ${latestEscrow.Amount} drops`);

    // Ripple EpochからISO形式に変換して表示
    const finishAfterRippleTime = Number(latestEscrow.FinishAfter);

    if (Number.isNaN(finishAfterRippleTime)) {
      console.log('⏰ 利用可能時間: 即座に利用可能（FinishAfter未設定）');
    } else {
      const finishAfterISO = rippleTimeToISOTime(finishAfterRippleTime);
      console.log(
        `⏰ 利用可能時間: ${new Date(finishAfterISO).toLocaleString()}`,
      );
    }

    // 条件付きエスクローかどうか確認
    if (!latestEscrow.Condition) {
      console.log('❌ このエスクローは条件付きエスクローではありません');
      console.log(
        '💡 通常のエスクロー完了には escrowFinish.ts を使用してください',
      );
      return false;
    }

    console.log(`🔐 条件: PREIMAGE-SHA-256`);

    // 現在時刻をRipple Epochに変換して比較
    const currentTime = isoTimeToRippleTime(new Date().toISOString());

    if (
      !Number.isNaN(finishAfterRippleTime) &&
      currentTime < finishAfterRippleTime
    ) {
      const remainingTime = finishAfterRippleTime - currentTime;
      const finishAfterISO = rippleTimeToISOTime(finishAfterRippleTime);
      console.log(`⏳ 条件付きエスクローはまだ利用可能ではありません`);
      console.log(
        `⏰ 残り時間: ${remainingTime}秒 (${new Date(finishAfterISO).toLocaleString()})`,
      );
      return false;
    }

    console.log('✅ 条件付きエスクローが利用可能です');

    // エスクロー作成時と同じPreimageからFulfillmentを再生成
    const preimageData = Buffer.from(preimageHex, 'hex');
    const myFulfillment = new cc.PreimageSha256();
    myFulfillment.setPreimage(preimageData);
    const fulfillment = myFulfillment
      .serializeBinary()
      .toString('hex')
      .toUpperCase();

    console.log(`🔑 使用するFulfillment: ${fulfillment}`);
    console.log(`🔒 エスクローのCondition: ${latestEscrow.Condition}`);

    // エスクローを作成したトランザクションを取得してSequenceを取得
    const createTx: TxResponse<Transaction> = await client.request({
      command: 'tx',
      transaction: latestEscrow.PreviousTxnID,
    });

    // エスクロー作成時のSequence（Ticketで作成した場合はTicketSequence）がOfferSequenceになる
    const offerSequence =
      createTx.result.tx_json.Sequence ||
      createTx.result.tx_json.TicketSequence;
    if (offerSequence === undefined) {
      throw new Error(
        'エスクロー作成トランザクションのSequenceを取得できませんでした',
      );
    }
    console.log(`🔢 エスクローシーケンス: ${offerSequence}`);
    console.log(`👤 エスクロー作成者: ${latestEscrow.Account}`);
    console.log(`📥 受取人: ${latestEscrow.Destination}`);

    // エスクロー完了トランザクション
    // Account: エスクロー完了を実行するアカウント（受取人）
    // Owner: エスクローを作成したアカウント
    const escrowFinish: EscrowFinish = {
      TransactionType: 'EscrowFinish',
      Account: latestEscrow.Destination, // 受取人がエスクロー完了を実行
      Owner: latestEscrow.Account, // エスクローを作成したアカウント
      OfferSequence: offerSequence,
      Condition: latestEscrow.Condition, // 条件を指定
      Fulfillment: fulfillment, // Fulfillmentを指定
    };

    console.log('📝 条件付きエスクロー完了トランザクションを送信しています...');
    console.log(`👤 完了実行者: ${latestEscrow.Destination}`);

    // トランザクションの送信
    const response = await client.submitAndWait(escrowFinish, {
      wallet: recipient,
    });

    // 結果の検証
    validateTransactionResult(response);

    console.log('✅ 条件付きエスクローが正常に完了しました！');
    console.log(`🔗 トランザクションハッシュ: ${response.result.hash}`);
    logExplorerUrl(response.result.hash);

    // 受取人の残高確認
    const recipientAccountInfo = await client.request({
      command: 'account_info',
      account: recipient.address,
    });

    console.log(
      `💰 受取人の新しい残高: ${dropsToXrp(recipientAccountInfo.result.account_data.Balance)} XRP`,
    );
    return true;
  } catch (error) {
    console.error('❌ エラーが発生しました:', error);

    if (error instanceof Error) {
      if (error.message.includes('tecNO_ENTRY')) {
        console.error(
          '💡 エスクローが見つかりません。エスクローIDを確認してください。',
        );
      } else if (error.message.includes('tecNO_PERMISSION')) {
        console.error(
          '💡 権限がありません。受取人アカウントで実行してください。',
        );
      } else if (error.message.includes('tecCRYPTOCONDITION_ERROR')) {
        console.error(
          '💡 暗号条件エラーです。Fulfillmentが正しくない可能性があります。',
        );
        console.error(
          '💡 エスクロー作成時に生成された正しいFulfillmentを使用してください。',
        );
      } else if (error.message.includes('tecINVALID_ACCOUNT')) {
        console.error(
          '💡 無効なアカウントです。アカウント情報を確認してください。',
        );
      } else if (error.message.includes('tecNO_ESCROW')) {
        console.error(
          '💡 エスクローが存在しません。既に完了またはキャンセルされている可能性があります。',
        );
      }
    }
    return false;
  } finally {
    await client.disconnect();
    console.log('👋 接続を終了しました');
  }
}

// スクリプトが直接実行された場合の処理
if (import.meta.url === `file://${process.argv[1]}`) {
  finishConditionalEscrow().then((success) => {
    if (!success) {
      process.exit(1);
    }
  });
}
