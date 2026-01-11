
import { GoogleGenAI } from "@google/genai";
import { ResearchRequest } from "../types";
import { SYSTEM_INSTRUCTION } from "../constants";

export const generateAcademicResearchStream = async (
  request: ResearchRequest,
  onChunk: (text: string) => void,
  onSources: (sources: any[]) => void,
  onComplete: (fullText: string) => void,
  onError: (error: string) => void
) => {
  try {
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY as string });
    
    const responseStream = await ai.models.generateContentStream({
      model: 'gemini-3-pro-preview',
      contents: [
        { 
          role: 'user', 
          parts: [{ 
            text: `إشكالية البحث: ${request.topic}. 
                  سياق الجلسة: ${JSON.stringify(request.history || [])}` 
          }] 
        }
      ],
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        temperature: 0.4, // حرارة منخفضة لضمان الدقة والمصداقية
        tools: [{ googleSearch: {} }],
        thinkingConfig: { thinkingBudget: 12000 } // ميزانية تفكير قصوى للتحليل المعقد
      },
    });

    let fullText = "";
    for await (const chunk of responseStream) {
      const chunkText = chunk.text;
      if (chunkText) {
        fullText += chunkText;
        onChunk(fullText);
      }
      
      // استخراج المصادر إذا وجدت في الـ grounding metadata
      const groundingMetadata = chunk.candidates?.[0]?.groundingMetadata;
      if (groundingMetadata?.groundingChunks) {
        onSources(groundingMetadata.groundingChunks);
      }
    }
    onComplete(fullText);
    
  } catch (error: any) {
    console.error("JurisAI Auth Error:", error);
    onError(error.message || "فشل الاتصال بنظام المصداقية الرقمي.");
  }
};
