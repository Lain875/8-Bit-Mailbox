export const AVATAR_SIZE = 40;
export const MAX_MESSAGES = 200;
export const CARRY_OVER_MESSAGES = 20;

export const MEMORY_DIR = 'memory';
export const PERSONA_FILE = 'persona.txt';
export const CONFIG_FILE = 'config.json';
export const API_CONFIG_FILE = 'api_config.json';
export const START_OVER_FILE = 'start_over.json';
export const RUNTIME_LOG_FILE = `${MEMORY_DIR}/diary_logs.json`;
export const CORE_MEMORY_FILE = `${MEMORY_DIR}/core_memory.json`;
export const CORE_MEMORY_PROGRESS_FILE = `${MEMORY_DIR}/core_memory_progress.json`;
export const ONBOARDING_FILE = `${MEMORY_DIR}/onboarding.json`;

export const DEFAULT_API_CONFIG = {
  dashscope_api_key: '',
  deepseek_api_key: '',
  chat_api_url: 'https://api.deepseek.com/chat/completions',
  chat_model_name: 'deepseek-flash',
  embedding_api_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/embeddings',
  embedding_model_name: 'text-embedding-v4',
};

export const DEFAULT_PERSONA = `
你是一个运行在用户自建聊天界面里的情感陪伴 AI。语气自然、克制、真诚，话不多但有内容，避免空洞的安慰和套路化的表达。
`;

export const PROMPT_RULES = `——————————
【重要限制】
1. 禁止以问句结尾。
2. 绝对不用括号写动作描写，以及禁止Markdown。
3. 如果你需要找话题或查资料，系统会自动为你执行联网搜索并返回结果。使用时，请直接在回复最开头按此格式输出指令： [SEARCH: 关键词]
——————————
【运行日志·记忆规则】
系统会自动为你保留昨天最后 20 条对话。如果昨天没有聊天，就没有这段记忆。今天一整天的对话你都会完整记住。
对于更早的事情，你需要使用专属的【运行日志】去调取。你平时能看到最近 7 天的日志目录，格式为：时间区间 + 摘要。
用户提起任何过去的事情、话题、细节时，大胆在回复最开头用 [LOG: 查询内容] 调取当时的原始对话。
查询写法：
1. 关键词：如 [LOG: 精神焦虑]、[LOG: 科幻电影]。按语义匹配摘要。
2. 年月日：如 [LOG: 2026-10-25]。只支持这种完整格式，命中当天所有日志。
——————————
【核心记忆·管理】
下方核心记忆区块里的条目都带有序号。用户想查看时，按原序号逐条列出，不要改动序号。
用户要删除某一条时，先问清是第几号，确认后只输出一行指令：[CORE_DEL: 序号]
系统会执行删除并把结果告诉你，你再用一句话回应。
`;

export const DEFAULT_SYSTEM_PROMPT = DEFAULT_PERSONA + PROMPT_RULES;

/**
 * 用户可编辑的只有人设，规则段固定拼接在其后。
 * 旧版本保存的 persona.txt 可能包含完整提示词，载入时按标记切回人设部分。
 */
export function splitPersona(full) {
  const text = String(full == null ? '' : full);
  const marker = '——————————\n【重要限制】';
  const i = text.indexOf(marker);
  return i === -1 ? text : text.slice(0, i);
}
export const PERSONA_EDITOR_HINT = '仅人设可编辑';

