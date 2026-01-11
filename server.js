
const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const { GoogleGenAI } = require('@google/genai');

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

const PORT = 3001;

// استخدام نموذج متقدم للبحث المعقد
const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

app.post('/api/research', async (req, res) => {
  const { topic, language, history } = req.body;

  try {
    const systemInstruction = `
      You are a high-level Academic Scholar. 
      Strict Rule: No general summaries. No basic definitions. 
      Focus on: Legal lacunae (loopholes), doctrinal conflicts, and teleological interpretation.
      Style: Deep Academic Prose. No bullet points.
      Current Language: ${language === 'ar' ? 'Arabic' : 'English'}.
    `;

    const response = await ai.models.generateContent({
      model: 'gemini-3-pro-preview', // استخدام نسخة Pro للعمق الأكاديمي
      contents: [
        { role: 'user', parts: [{ text: `الموضوع المطلوب تحليله نقدياً وعميقاً: ${topic}. التاريخ البحثي: ${JSON.stringify(history)}` }] }
      ],
      config: {
        systemInstruction: systemInstruction,
        temperature: 0.7, // درجة حرارة متزنة للدقة الأكاديمية
        thinkingConfig: { thinkingBudget: 4000 } // تفعيل التفكير العميق للنتائج الأكاديمية
      }
    });

    res.json({ text: response.text });

  } catch (error) {
    console.error('API Error:', error);
    res.status(500).json({ error: 'حدث خطأ في الاتصال بالذكاء الاصطناعي' });
  }
});

app.listen(PORT, () => {
  console.log(`✅ JurisAI Backend is running on http://localhost:${PORT}`);
});
