# Installation and settings

[User guide](README.md)

## Requirements

- Foundry VTT 14 and the SWADE system (developed against 6.0.4).
- The official Pathfinder for Savage Worlds content you intend to use. The module was developed using Core Rules, Bestiary 1 and manually configured Magus content. Other content is not comprehensively reviewed.
- A GM online for shared actions that need GM permissions.

Generally, don't use other SWADE automation modules as these will most likely clash with this one. As Action Bar used Better Rolls 2 for inspiration, it is specifically incompatible with it (efficiently replacing it, or at least trying to). 

## Installing manually

1. Download the release ZIP.
2. Extract its contents so that the module manifest is at `Data/modules/swade-combat-hud/module.json` in your Foundry user-data directory. Avoid accidentally creating a second nested module folder.
3. Launch or return to the desired SWADE world.
4. Open Manage Modules in Foundry's settings, enable **SWADE Action Bar**, and disable Better Rolls 2.
5. Apply the changes and reload the world. Select a token you control.

When updating manually, return to Setup, replace the previous module folder with the new complete release, reopen the world, and reload all connected clients.

## Settings

- **Use the action bar:** a setting for the current client. Disable it if you want to restore the normal Foundry macro hotbar and standard interactions.
- **Players can use Apply to all:** a world setting for the GM. When disabled, the GM manages bulk application of attack results. When enabled, the attacker's owner can use the bulk button too; a GM must be connected to process requests requiring GM permissions.

The ordinary character sheet and combat tracker remain available. The Action Bar is an alternative way of carrying out actions, not a replacement for the actor data or the game master.

**Next:** [Basic controls](basic-controls.md)
