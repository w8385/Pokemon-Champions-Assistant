import ast
import io
import json
import sys
import tokenize

payload = json.load(sys.stdin)
text = payload['text']
ast.parse(text, filename=payload['path'])
lines = text.splitlines(keepends=True)
comments = []
for token in tokenize.generate_tokens(io.StringIO(text).readline):
    if token.type != tokenize.COMMENT:
        continue
    start = sum(len(line) for line in lines[:token.start[0] - 1]) + token.start[1]
    offset = len(text[:start].encode('utf-16-le')) // 2
    length = len(token.string.encode('utf-16-le')) // 2
    comments.append({'start': offset, 'end': offset + length, 'text': token.string})
json.dump(comments, sys.stdout)
