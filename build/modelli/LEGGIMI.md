# Il modello dei Documenti

Arnia trasforma i brani dei documenti in vettori con un piccolo modello multilingue che porta con sé:
[`Xenova/multilingual-e5-small`](https://huggingface.co/Xenova/multilingual-e5-small), versione quantizzata int8
(`onnx/model_quantized.onnx`, circa 118 MB), licenza MIT. L'app non lo scarica mai: sta dentro il pacchetto
(`electron-builder.yml`, `extraResources`, in `Resources/modelli`).

I file del modello non stanno nel repository. Prima di `npm run start` con i Documenti:

```
node scripts/modello-e5.mjs
```

Lo script scarica da Hugging Face una revisione fissata (scritta nel file) in `build/modelli/multilingual-e5-small/`:
`config.json`, `tokenizer.json`, `tokenizer_config.json`, `special_tokens_map.json` e `onnx/model_quantized.onnx`, e
controlla lo sha256 di ognuno. Se un file non coincide lo cancella e termina con un errore. Rilanciarlo rifà solo i
file che mancano.

`npm run pacchetto`, `pacchetto:mac` e `pacchetto:win` lanciano prima lo stesso script (`prepacchetto*` in
`package.json`): se il modello manca lo scaricano, se un file non coincide con il suo sha256 il pacchetto non si
costruisce. Così non esce mai un'app senza modello.

Per cambiare modello o revisione si cambiano `REVISION` e gli sha256 nello script.
