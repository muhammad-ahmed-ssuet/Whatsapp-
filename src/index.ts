import 'dotenv/config';
import { startBot } from './bot.js';
import logger from './utils/logger.js';

startBot().catch((err) => {
  logger.fatal({ err }, '💥 Fatal error — bot crashed');
  process.exit(1);
});
