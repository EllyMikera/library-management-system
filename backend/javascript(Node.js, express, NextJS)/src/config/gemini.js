const { GoogleGenAI } = require('@google/genai');
const environment = require('./environment');

if (!environment.gemini.apiKey) {
  module.exports = {
    models: {
      generateContent: async () => {
        throw new Error('Gemini API key is not configured');
      },
    },
  };
} else {
  module.exports = new GoogleGenAI({
    apiKey: environment.gemini.apiKey,
  });
}
