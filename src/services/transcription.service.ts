import fs from 'fs';
import Groq from 'groq-sdk';
import logger from '../utils/logger.js';

let _groqClient: Groq | null = null;

function getGroqClient(): Groq | null {
  if (_groqClient) return _groqClient;

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey || apiKey.includes('your-') || apiKey.trim() === '') {
    logger.warn('⚠️  GROQ_API_KEY not configured — transcription service disabled');
    return null;
  }

  _groqClient = new Groq({ apiKey });
  return _groqClient;
}

/**
 * Transcribes an audio file using Groq's Whisper Large V3 API.
 * Supports various formats including .ogg, .wav, .mp3, etc.
 *
 * @param filePath - Absolute path to the local audio file to transcribe
 * @returns        - The transcribed text, or null on failure
 */
export async function transcribeAudio(filePath: string): Promise<string | null> {
  const client = getGroqClient();
  if (!client) return null;

  try {
    if (!fs.existsSync(filePath)) {
      logger.error({ filePath }, '❌ Audio file does not exist for transcription');
      return null;
    }

    logger.debug({ filePath }, '🎙️  Sending audio file to Groq Whisper...');
    const response = await client.audio.transcriptions.create({
      file: fs.createReadStream(filePath),
      model: 'whisper-large-v3',
      language: 'ur', // Force Urdu transcription — prevents Whisper defaulting to Hindi
      response_format: 'text',
    });

    if (!response.text) {
      logger.warn({ filePath }, '⚠️  Whisper returned empty transcription');
      return null;
    }

    logger.info(
      { filePath, textPreview: response.text.slice(0, 80) },
      '🎙️  Audio transcription successful'
    );

    return response.text.trim();
  } catch (err) {
    logger.error({ err, filePath }, '❌ Audio transcription failed');
    return null;
  }
}
