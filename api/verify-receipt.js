import { GoogleGenAI, Type } from '@google/genai';
import formidable from 'formidable';
import fs from 'fs';

// 關閉 Vercel 預設 bodyParser 以便接收圖片檔案
export const config = {
  api: { bodyParser: false },
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const form = formidable({ multiples: true });

  form.parse(req, async (err, fields, files) => {
    if (err) {
      return res.status(500).json({ error: '圖片解析失敗' });
    }

    try {
      // 1. 讀取前端傳來的訂單資料與圖片
      const orderId = Array.isArray(fields.order_id) ? fields.order_id[0] : fields.order_id;
      const serviceFee = parseFloat(Array.isArray(fields.service_fee) ? fields.service_fee[0] : fields.service_fee) || 0;
      const orderNotes = Array.isArray(fields.order_notes) ? fields.order_notes[0] : (fields.order_notes || '無特別備註');

      const recFile = Array.isArray(files.receipt_image) ? files.receipt_image[0] : files.receipt_image;
      const payFile = Array.isArray(files.payment_image) ? files.payment_image[0] : files.payment_image;

      const recBase64 = fs.readFileSync(recFile.filepath).toString('base64');
      const payBase64 = fs.readFileSync(payFile.filepath).toString('base64');

      // 2. 初始化 Gemini AI (自動讀取 Vercel 環境變數 GEMINI_API_KEY)
      const ai = new GoogleGenAI();

      const prompt = `
        你是馬來西亞霹靂州(Perak)「霹靂幫手」平台的自動對帳審核員。
        訂單編號：#${orderId}
        原訂單客戶備註/清單：${orderNotes}
        本單純服務費：RM ${serviceFee.toFixed(2)}

        請嚴格比對第一張「商戶官方機印收據」與第二張「電子支付截圖」，並遵守以下鐵律：
        1. 單筆墊支上限為 RM 150。若收據總額超過 RM 150 且無管理員批核備註，has_anomaly 設為 true，並在 anomaly_reason 說明超額情況（核准墊支金額上限僅算 150）。
        2. 檢查收據商品是否與客戶備註一致，自動剔除幫手私自購買的飲料/零食等無關商品，不計入核准墊支金額。
        3. 核對收據總金額與電子支付截圖金額是否一致。若收據模糊、為無蓋章手寫單或金額不符，has_anomaly 設為 true。
        4. 幫手佣金固定為純服務費的 90%（即 ${(serviceFee * 0.9).toFixed(2)}），貨款實報實銷不抽成。
      `;

      // 3. 呼叫 Gemini 2.5 Flash 進行視覺審核並強制輸出 JSON
      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: [
          prompt,
          { inlineData: { data: recBase64, mimeType: recFile.mimetype || 'image/jpeg' } },
          { inlineData: { data: payBase64, mimeType: payFile.mimetype || 'image/jpeg' } },
        ],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              has_anomaly: { type: Type.BOOLEAN },
              anomaly_reason: { type: Type.STRING },
              approved_reimbursement: { type: Type.NUMBER },
              helper_commission_90: { type: Type.NUMBER },
              total_payout_to_helper: { type: Type.NUMBER },
            },
            required: [
              'has_anomaly',
              'anomaly_reason',
              'approved_reimbursement',
              'helper_commission_90',
              'total_payout_to_helper',
            ],
          },
        },
      });

      const resultData = JSON.parse(response.text);
      return res.status(200).json(resultData);

    } catch (error) {
      console.error('AI 審核錯誤:', error);
      return res.status(500).json({ error: 'AI 審核過程發生錯誤，請稍後再試' });
    }
  });
}

