# Active effects, recovery and GM decisions

[User guide](README.md)

## Seeing what is active

When no action is selected, the right side of the HUD can display active effects or casts rather than an action panel.

![Active effects row with Wild Attack, Vulnerable and Protection](images/active-effects.webp)

*The On row shows effects currently affecting Valeros, with remaining rounds where tracked. The visible × controls allow authorized users to end or remove an effect.*

- **On** lists relevant conditions and effects on the selected character.
- **Cast** lists supported powers maintained by the selected caster, with duration or remaining recipients where applicable.
- Click an available × to remove an effect or end a cast. The controls available depend on your permissions.

Do not remove effects simply because their source is not obvious; review the action or use the actor's normal effect interface if necessary.

## Recovery and maintenance

The module uses the existing combat tracker to schedule relevant recovery and effect procedures. For example:

- Shaken, Stunned and Bleeding Out use the applicable recovery workflow.
- At the appropriate time, supported shake-off or ongoing damage effects prompt the responsible user.
- When a tracked power needs maintenance, review the listed recipients and cost. Select which casts or recipients to maintain, replenish PP if necessary, or let the power end.

Outside combat, supported actions and effects still work, but round-based timing does not generally advance without the combat tracker. Certain effects are intentionally left to the GM to time or manage.

## GM decisions and exceptions

A player who owns the affected actor normally receives that actor's resistance or Soak prompts. The GM handles unowned NPCs and decisions requiring GM authority.

For the special cases below, the HUD assists with the dice rather than trying to control every aspect of the battlefield:

- **Push:** read the result, Apply the supported condition and move the target manually.
- **Break Things:** compare the attack's damage to the chosen or entered Hardness and adjudicate the actual scene object.
- **Deviation:** after a supported missed thrown or fired area attack, finish any rerolls and use Roll deviation on the chat card when available. Resolve the new targets from the shifted blast.
- **Evade:** when a supported effect allows Evade, the defender receives a resistance prompt. Resolve any movement and unusual rule case manually.
- **Persistent areas and environmental powers:** use supported damage, effect and maintenance workflows; the GM handles any special map movement, lighting, summoned creatures or other narrative consequences not automated by the module.
- **Custom items and optional rules:** inspect the configured Trait, damage, resource and effect data. The module does not promise to interpret every rule written only as item description text.

## If something does not work

- Check that Better Rolls 2 is disabled.
- Ensure the correct actor is selected and actually owns the relevant item or ability.
- Check whether the required modifier or target is selected and whether the action has enough PP, ammunition or charges.
- Ensure the GM and relevant players have reloaded after an update.
- Report the module/system versions, the action you attempted, the selected modifiers, and the resulting chat card or error. Try reproducing it in a test world without other automation modules if possible.

[Return to the user guide](README.md)
