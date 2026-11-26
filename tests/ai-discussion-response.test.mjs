import test from 'node:test';
import assert from 'node:assert/strict';
import * as discussion from '../ai-discussion-ui.mjs';

test('old server and plain-text HTTP failures produce actionable discussion errors',async()=>{
 assert.equal(typeof discussion.readDiscussionJSON,'function');
 for(const status of [404,405])await assert.rejects(discussion.readDiscussionJSON(new Response('Method Not Allowed',{status})),error=>/讨论/.test(error.message)&&/重启/.test(error.message)&&!/Unexpected token|JSON/.test(error.message));
 await assert.rejects(discussion.readDiscussionJSON(new Response('<html>Bad Gateway</html>',{status:502})),error=>/502/.test(error.message)&&!/<html>|Unexpected token/.test(error.message));
 await assert.rejects(discussion.readDiscussionJSON(new Response('<html>login</html>',{status:200})),/刷新|重启/);
 await assert.rejects(discussion.readDiscussionJSON(Response.json({error:'模型余额不足'},{status:502})),/模型余额不足/);
 assert.deepEqual(await discussion.readDiscussionJSON(Response.json({reply:'你好'})),{reply:'你好'});
});
