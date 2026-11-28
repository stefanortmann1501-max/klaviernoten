# Klaviernoten Probe

Privates, nicht-kommerzielles Hobby-Projekt: eine kleine Test-Seite, die prüft, ob ein Handy Klaviermusik aufnehmen und auf dem Gerät in Noten umrechnen kann. Nichts wird hochgeladen.

Bausteine und Lizenzen: siehe `lizenzen.html` und `assets/LICENSE-*.txt`.

- Tonerkennung: Transkun (Yujia Yan, Frank Cwitkowitz, Zhiyao Duan), MIT. Die Modell-Dateien stammen unverändert aus der ONNX-Fassung `TuesdayCrowd/transkun-onnx` (Hugging Face, MIT); das Hauptnetz ist nur in vier Stücke geteilt. Trainiert mit MAESTRO (CC BY-NC-SA 4.0), deshalb nicht-kommerziell.
- Rechenkern: onnxruntime-web 1.20.1 (Microsoft, MIT), unverändert; Hinweise zu Fremdteilen in `assets/THIRD-PARTY-onnxruntime.txt`.
- Beispiel-Aufnahme: CC0.
