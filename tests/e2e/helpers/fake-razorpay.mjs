/**
 * A pretend Razorpay for the browser tests; no key, network call or money is real.
 *  - Started directly, it serves the Orders API, and /pay/<order>, which plays an author who pays in the window.
 *  - Preloaded into the E2E API (NODE_OPTIONS=--import), it points calls to api.razorpay.com at that server.
 */
import { createHmac } from 'node:crypto';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const ORIGIN = 'http://localhost:5102';

if (import.meta.url !== pathToFileURL(process.argv[1] ?? '').href) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, init) =>
    realFetch(String(url).replace('https://api.razorpay.com', ORIGIN), init);
} else {
  const orders = new Map();
  http
    .createServer(async (req, res) => {
      const json = (status, body) => {
        res.writeHead(status, {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(JSON.stringify(body));
      };
      const [, first, second, id] = req.url.split('?')[0].split('/');
      if (first === 'pay') {
        const order = orders.get(second);
        const payment = `pay_${second}`;
        order.payments = [
          {
            id: payment,
            order_id: second,
            status: 'captured',
            amount: order.amount,
            currency: 'INR',
          },
        ];
        return json(200, {
          razorpay_order_id: second,
          razorpay_payment_id: payment,
          razorpay_signature: createHmac('sha256', 'pretend-secret')
            .update(`${second}|${payment}`)
            .digest('hex'),
        });
      }
      if (second !== 'orders') return json(200, { ok: true });
      if (!id) {
        let body = '';
        for await (const chunk of req) body += chunk;
        const order = { ...JSON.parse(body), id: `order_${orders.size + 1}`, payments: [] };
        orders.set(order.id, order);
        return json(200, order);
      }
      const order = orders.get(id);
      return order
        ? json(200, { items: order.payments })
        : json(400, { error: { description: 'The id provided does not exist' } });
    })
    .listen(5102);
}
