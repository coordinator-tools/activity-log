"""Prepare pinned, same-origin browser OCR assets. No document data is sent."""
from pathlib import Path
import base64
import hashlib
import io
import tarfile
import urllib.request

ROOT = Path(__file__).resolve().parent.parent / 'vendor' / 'ocr'
PACKAGES = [
    ('https://registry.npmjs.org/tesseract.js/-/tesseract.js-6.0.1.tgz', '/sPvMvrCtgxnNRCjbTYbr7BRu0yfWDsMZQ2a/T5aN/L1t8wUQN6tTWv6p6FwzpoEBA0jrN2UD2SX4QQFRdoDbA==', {
        'dist/tesseract.esm.min.js': 'tesseract.esm.min.js', 'dist/worker.min.js': 'worker.min.js',
        'LICENSE.md': 'TESSERACT-LICENSE.md', 'dist/worker.min.js.LICENSE.txt': 'worker.min.js.LICENSE.txt', 'dist/tesseract.min.js.LICENSE.txt': 'tesseract.min.js.LICENSE.txt'}),
    ('https://registry.npmjs.org/tesseract.js-core/-/tesseract.js-core-6.0.0.tgz', '1Qncm/9oKM7xgrQXZXNB+NRh19qiXGhxlrR8EwFbK5SaUbPZnS5OMtP/ghtqfd23hsr1ZvZbZjeuAGcMxd/ooA==', {
        'tesseract-core-lstm.wasm.js': 'tesseract-core-lstm.wasm.js',
        'tesseract-core-simd-lstm.wasm.js': 'tesseract-core-simd-lstm.wasm.js', 'LICENSE': 'CORE-LICENSE.txt'}),
    ('https://registry.npmjs.org/@tesseract.js-data/kor/-/kor-1.0.0.tgz', 'tepYhsYiRJ8E44R27MHxVteEDDLfYQxuvM6u4JlEHcCYqwpefvI5TGzoMgB67kunOvtyEJYtT5zfJ/6R6FVU9w==', {'4.0.0_best_int/kor.traineddata.gz': 'lang/kor.traineddata.gz'}),
    ('https://registry.npmjs.org/@tesseract.js-data/eng/-/eng-1.0.0.tgz', 'mbTumm6KQPUHyzTPQaF3ObXYnx0SqqfV2nabqFVQBwD6Kl7PhGSLSzOlfFTWy0P3BjghaSKA2W9GB19Jk+ZcTg==', {'4.0.0_best_int/eng.traineddata.gz': 'lang/eng.traineddata.gz'}),
]

def main():
    for url, digest, files in PACKAGES:
        data = urllib.request.urlopen(url, timeout=90).read()
        assert base64.b64encode(hashlib.sha512(data).digest()).decode() == digest, 'OCR asset integrity mismatch'
        with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as package:
            for source, destination in files.items():
                target = ROOT / destination
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(package.extractfile('package/' + source).read())
    (ROOT / 'DATA-NOTICE.txt').write_text('Korean and English trained data: https://github.com/naptha/tessdata (4.0.0_best_int). Upstream data license: Apache-2.0; see CORE-LICENSE.txt. Distributed from pinned @tesseract.js-data/kor and @tesseract.js-data/eng 1.0.0 npm archives. No user documents are included.\n', encoding='utf-8')
    print('Pinned OCR assets ready (Korean + English, same-origin only).')

if __name__ == '__main__':
    main()
