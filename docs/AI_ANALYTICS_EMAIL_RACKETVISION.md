# Draft email to the RacketVision authors (to be sent by the owner)

The legal review recommends getting written permission before investing in an alternative racket tracker.
Contacts: the paper's authors on arXiv 2511.17045; repository https://github.com/OrcustD/RacketVision (owner
`OrcustD`, copyright holder "Linfeng Dong" in the LICENSE file). Check the current contact on the repository.

**Subject:** Commercial use of RacketVision (code, dataset, model weights): permission request

Dear Dr. Dong and co-authors,

Thank you for RacketVision. We develop AngleMotion, a commercial web application for tennis coaches that analyses
video in the user's browser, and your ball and racket work is very relevant to what we want to build.

Before using it we want to be sure of our rights, and we would be grateful for written answers to these questions:

1. **Code.** The repository is MIT-licensed. We understand we may use and modify it commercially, with the
   copyright notice kept. Is that right?
2. **Dataset footage.** The Hugging Face dataset is tagged MIT, but the card does not say where the videos come
   from. Where were the tennis, badminton and table-tennis clips obtained, and do you hold (or have permission
   for) the rights to train commercial models on them and to redistribute them?
3. **Model weights.** The checkpoints at huggingface.co/linfeng302/RacketVision-Models have no licence. May we
   (a) run them for commercial inference, including in a web browser, (b) convert and quantise them (for example
   to ONNX), (c) redistribute them inside a web application, (d) fine-tune them, and (e) ship the fine-tuned
   models commercially? If so, under what licence and what attribution?
4. **Training data.** Were any of the weights trained on data with a non-commercial or research-only licence?

If you prefer, we could also agree a short licence letter. We will credit your work as you request.

Kind regards,
[name], AngleMotion
[contact]

(Send from the owner's own address. Do not attach or quote the legal review.)
