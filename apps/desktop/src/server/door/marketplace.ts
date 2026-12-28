/**
 * The Marketplace's lists and a bot's file from appu.bot, for the page: read as the desktop app reads them (that origin
 * alone, size-capped, checked against the schema) and passed on as they came, as the page does the same reading itself.
 */
import { siteText, type DirectoryFetch } from '@appubot/chat-core';
import {
  BOTS_INDEX_URL, BOT_FILE_BYTES_MAX, DIRECTORY_INDEX_BYTES_MAX, DIRECTORY_INDEX_URL, SITE_URL, SKILLS_INDEX_BYTES_MAX, SKILLS_INDEX_URL,
  directoryBotFileUrl, parseBotFile, parseDirectoryIndex, parseSkillsIndex,
} from '@appubot/protocol';

export async function marketplaceFile(get: DirectoryFetch, path: string, slug: string | undefined): Promise<string> {
  const checked = async (url: string, max: number, check: (text: string) => unknown): Promise<string> => {
    const text = await siteText(get, url, max);
    check(text);
    return text;
  };
  if (slug) {
    const url = directoryBotFileUrl(slug, SITE_URL);
    if (!url) throw new Error('not a directory slug');
    return checked(url, BOT_FILE_BYTES_MAX, parseBotFile);
  }
  if (path === '/skills/index.json') return checked(SKILLS_INDEX_URL, SKILLS_INDEX_BYTES_MAX, (t) => parseSkillsIndex(JSON.parse(t)));
  const bots = (url: string): Promise<string> => checked(url, DIRECTORY_INDEX_BYTES_MAX, (t) => parseDirectoryIndex(JSON.parse(t)));
  return bots(BOTS_INDEX_URL).catch(() => bots(DIRECTORY_INDEX_URL));
}
