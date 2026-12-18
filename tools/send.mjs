const result = await fetch('http://127.0.0.1:8788/' + process.argv[2], {
  method: 'POST', headers: { 'X-Local-Mock': '1' }, redirect: 'error',
});
console.log(result.status, await result.text());
if (!result.ok) process.exitCode = 1;
