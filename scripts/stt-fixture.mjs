// Um grafo ONNX Identity (opset 13, int64 [1, 2]) para iniciar o motor real sem
// baixar o Whisper. Não simula o transformers nem o onnxruntime.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function writeSttFixture(userData) {
  const root = join(userData, 'modelos', 'diretor-test-stt');
  mkdirSync(join(root, 'onnx'), { recursive: true });
  writeFileSync(join(root, 'config.json'), JSON.stringify({ model_type: 'bert' }));
  writeFileSync(join(root, 'onnx', 'model.onnx'), Buffer.from(
    'CAg6hwEKKAoJaW5wdXRfaWRzEhFsYXN0X2hpZGRlbl9zdGF0ZSIISWRlbnRpdHkSGWRpcmV0b3Itc3R0LXJ1bnRpbWUtY2hlY2taGwoJaW5wdXRfaWRzEg4KDAgHEggKAggBCgIIAmIjChFsYXN0X2hpZGRlbl9zdGF0ZRIOCgwIBxIICgIIAQoCCAJCBAoAEA0=',
    'base64',
  ));
}
