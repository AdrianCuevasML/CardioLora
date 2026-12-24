// GET /holter/app/ and /holter/app/:file -> web app files.
// APP_FILES (name -> {type, body}) is generated from raspberry/node-red/app/ by build_flows.py.
const name = (msg.req.params && msg.req.params.file) || 'index.html';
// the page uses relative URLs (app.css, app.js), so it must be served from /holter/app/
if (!(msg.req.params && msg.req.params.file) && !msg.req.originalUrl.split('?')[0].endsWith('/')) {
    msg.statusCode = 301;
    msg.headers = { Location: '/holter/app/' };
    msg.payload = '';
    return msg;
}
const f = APP_FILES[name];
msg.headers = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-cache',
};
if (!f) {
    msg.statusCode = 404;
    msg.headers['Content-Type'] = 'text/plain; charset=utf-8';
    msg.payload = 'Not found';
    return msg;
}
msg.statusCode = 200;
msg.headers['Content-Type'] = f.type;
if (name === 'index.html') {
    msg.headers['Content-Security-Policy'] = "default-src 'self'; script-src 'self'; style-src 'self'; " +
        "img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
    msg.headers['X-Frame-Options'] = 'DENY';
}
msg.payload = f.body;
return msg;
