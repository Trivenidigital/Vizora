import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { Client } from 'minio';

// Exercise the real MinIO poller with the patched stream-json adapter. Mock
// only the network response so a renamed entry point or parser API fails here.
it('reads a MinIO notification split across chunks after an empty heartbeat', async () => {
  const client = new Client({ endPoint: 'localhost' });
  const record = { eventName: 's3:ObjectCreated:Put', s3: { object: { key: 'menu.png' } } };
  const body = JSON.stringify({ Records: [record] });
  const response = Readable.from([
    Buffer.from('{"Records":null}\n' + body.slice(0, 8)),
    Buffer.from(body.slice(8) + '\n'),
  ]) as IncomingMessage;
  jest.spyOn(client, 'makeRequestAsync').mockResolvedValue(response);

  const poller = client.listenBucketNotification('vizora-content', '', '', ['s3:ObjectCreated:*']);
  try {
    const received = await new Promise((resolve, reject) => {
      poller.once('notification', resolve);
      poller.once('error', reject);
    });
    expect(received).toEqual(record);
  } finally {
    poller.stop();
  }
});
