/**
 * A pretend Razorpay for the browser tests; no key, network call or money is real.
 *  - Started directly, it serves the Payment Links API and a page with one "Pay" link.
 *  - Preloaded into the E2E API (NODE_OPTIONS=--import), it points calls to api.razorpay.com at that server.
 */
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const ORIGIN = 'http://localhost:5102';

if (import.meta.url !== pathToFileURL(process.argv[1] ?? '').href) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, init) =>
    realFetch(String(url).replace('https://api.razorpay.com', ORIGIN), init);
} else {
  const links = new Map();
  http
    .createServer(async (req, res) => {
      const json = (status, body) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      const [, first, second, id, action] = req.url.split('?')[0].split('/');
      if (first === 'pay') {
        const link = links.get(second);
        if (id !== 'done') {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          return res.end(`<h1>Pretend Razorpay</h1><a href="/pay/${second}/done">Pay</a>`);
        }
        link.status = 'paid';
        link.payments = [{ payment_id: `pay_${second}` }];
        res.writeHead(302, { Location: link.callback_url });
        return res.end();
      }
      if (second !== 'payment_links') return json(200, { ok: true });
      if (!id) {
        let body = '';
        for await (const chunk of req) body += chunk;
        const plink = `plink_${links.size + 1}`;
        const link = {
          ...JSON.parse(body),
          id: plink,
          status: 'created',
          short_url: `${ORIGIN}/pay/${plink}`,
          payments: null,
        };
        links.set(plink, link);
        return json(200, link);
      }
      const link = links.get(id);
      if (!link) return json(400, { error: { description: 'The id provided does not exist' } });
      if (action === 'cancel') link.status = 'cancelled';
      return json(200, link);
    })
    .listen(5102);
}
