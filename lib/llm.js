/* LLM 客户端：由调用方注入 config（读取 baseUrl/apiKey/model），不依赖全局变量 */
function createLlmClient(config) {

/* ------------------------------------------------------------- LLM 调用 */
async function llm(messages, opts = {}) {
  if (!config.apiKey) return null;
  try {
    const res = await fetch(config.baseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.apiKey },
      body: JSON.stringify({ model: config.model, messages, temperature: opts.temp ?? 0.7, max_tokens: 1600 }),
    });
    if (!res.ok) return null;
    const j = await res.json();
    return j.choices?.[0]?.message?.content || null;
  } catch { return null; }
}
const parseJSON = (s) => {
  if (!s) return null;
  const m = s.match(/\{[\s\S]*\}/);
  try { return JSON.parse(m ? m[0] : s); } catch { return null; }
};


  return { llm, parseJSON };
}
module.exports = { createLlmClient };
