# universal-balance-band

Shows credit balances from services you choose, in a line above the chat prompt. Nothing is preset: you name each service, its balance URL, and the field that holds the balance.

## Setup

When you install it, fill in:

- **Services to show**: a JSON list. Each item:
  - `label`: the name shown in the band
  - `url`: an endpoint that returns JSON
  - `header`: the header that carries your key, such as `Authorization`
  - `prefix`: optional text before the key, such as `Bearer`
  - `path`: dotted path to the balance in the JSON, such as `data.credits`
  - `keySlot`: 1, 2 or 3, which key field to use
  - `unit`: optional label after the number
- **API key 1, 2, 3**: your keys. These are stored as sensitive values and sent only to the URL of the service that uses them.

Example:

```json
[{"label":"Service A","url":"https://api.example.com/balance","header":"Authorization","prefix":"Bearer","path":"data.credits","keySlot":1,"unit":"credits"}]
```

The band refreshes at session start and after each reply. Nothing is read from your machine except the keys you enter.
