import assert from 'node:assert/strict';
import test from 'node:test';
import { isControlledUrl } from './inference-host';

test('only infrastructure the RM controls can serve the model', () => {
  for (const url of ['http://127.0.0.1:8080/v1', 'http://localhost:11434/v1', 'http://[::1]:8080/v1', 'http://10.1.2.3/v1', 'http://172.20.0.4/v1', 'http://192.168.0.10/v1', 'http://rm-inferencia:8080/v1', 'http://llm.internal/v1'])
    assert.equal(isControlledUrl(url, {}), true, url);
  for (const url of ['https://api.openai.com/v1', 'https://api.anthropic.com', 'https://openrouter.ai/api/v1', 'https://api.deepseek.com', 'http://8.8.8.8/v1', 'http://172.32.0.1/v1', 'http://134744072/v1', 'http://0x8080808/v1', 'http://localhost.evil.com/v1', 'http://user:pw@127.0.0.1/v1', 'ftp://127.0.0.1', 'nada'])
    assert.equal(isControlledUrl(url, {}), false, url);
});

test('an RM server outside the private network needs the server-side allow list and https', () => {
  const env = { RM_AI_ALLOWED_HOSTS: 'ia.rmsistema.com.br' };
  assert.equal(isControlledUrl('https://ia.rmsistema.com.br/v1', env), true);
  assert.equal(isControlledUrl('http://ia.rmsistema.com.br/v1', env), false);
  assert.equal(isControlledUrl('https://ia.rmsistema.com.br/v1', {}), false);
});
