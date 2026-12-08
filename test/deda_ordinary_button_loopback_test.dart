import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import '../lib/deda_stage03_lab_uid_storage_2026_11_25.dart';

void main() {
  test('debug control posts token and command once and refuses a redirect', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 8764);
    final commands = <Map<String, dynamic>>[];
    server.listen((request) async {
      final body = await utf8.decoder.bind(request).join();
      commands.add({
        'method': request.method,
        'path': request.uri.path,
        'token': request.headers.value(HttpHeaders.authorizationHeader),
        'command': jsonDecode(body),
      });
      if (commands.length == 2) {
        request.response.statusCode = 307;
        request.response.headers.set(HttpHeaders.locationHeader, '/should-not-follow');
      } else {
        request.response.headers.contentType = ContentType.json;
        request.response.write('{"frameId":"FRAME_03","replayed":false}');
      }
      await request.response.close();
    });
    const command = {'type': 'buy-frame', 'frameId': 'FRAME_03'};
    try {
      expect(await sendDedaOrdinaryDebugCommand('synthetic-token', command),
          {'frameId': 'FRAME_03', 'replayed': false});
      await expectLater(sendDedaOrdinaryDebugCommand('synthetic-token', command),
          throwsStateError);
      expect(commands, List.filled(2, {
        'method': 'POST', 'path': '/section-command',
        'token': 'Bearer synthetic-token', 'command': command,
      }));
    } finally {
      await server.close(force: true);
    }
  });
}
