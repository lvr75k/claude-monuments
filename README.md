# Monuments autour de moi (version gratuite)

Site statique, sans compte, sans clé API et sans serveur.

1. La position (GPS ou lieu écrit) donne les lieux proches grâce à l'API de Wikipédia.
2. Un petit modèle d'IA ([DINOv2-small](https://huggingface.co/Xenova/dinov2-small)), exécuté dans le navigateur avec [Transformers.js](https://github.com/huggingface/transformers.js), compare la photo aux images de ces lieux.
3. L'utilisateur choisit parmi les 3 plus ressemblants et lit le résumé Wikipédia.

La photo ne quitte jamais l'appareil. La position est envoyée à Wikipédia.

## Limites

- Seuls les lieux qui ont un article géolocalisé et une image sur Wikipédia en français sont reconnus.
- Les œuvres exposées dans un musée ne sont pas prises en charge.
- Le score de ressemblance n'est pas une probabilité.

## Essayer sur un ordinateur

    python3 -m http.server 8000

Puis ouvrir http://localhost:8000.

L'autre version, qui utilise Claude, est sur la branche `claude/sleepy-galileo-mvvxhy`.
