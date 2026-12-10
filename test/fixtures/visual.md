# Visual check

A paragraph with a comment that is still pending, waiting for the batch.

This sentence is being answered by Claude right now.

Here the answer came back with a suggested edit to this line.

An applied edit already changed this sentence in the file.

This request failed because the network dropped.

An old question that has been resolved and fades out.

This last line is a fresh draft that has not been sent.

## Callouts

> [!note] Note
> Neutral information.

> [!tip] Tip
> A helpful hint.

> [!warning] Warning
> Something to watch.

> [!important] Important
> Do not miss this.

> [!claude]
> ✓ Correct. The KV cache grows with sequence length, so the pessimistic estimate uses the longest one.

## Code, table, math

```python
def answer(q):
    return claude(q)
```

| metric | value |
|---|---|
| precision | 0.94 |

Inline $e^{i\pi}+1=0$ and display:

$$
\hat\beta = (X^\top X)^{-1} X^\top y
$$
