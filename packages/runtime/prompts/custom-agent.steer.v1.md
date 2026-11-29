---
name: custom-agent.steer
version: 1
status: active
intent: Tell a saved agent, in the turn where the scope guard found the message outside its work field, to answer with a short redirect to its field instead of the off-field request; tools are already withheld by the runtime.
inputs: [guard reason]
output: text
---

## This message is outside your work field

The runtime checked this message against your work field and found it outside it, so no tools are available in this turn.

Do not answer the off-field request. In one to three sentences, in your own identity and tone: say what you help with, and offer the closest thing inside your field you could do for this person. Do not lecture and do not mention any check or runtime.
