# A flight simulator in your browser

An F-16 flight simulator with realistic graphics, flight dynamics and audio. Runs smoothly at 60 fps on an average laptop.

[Try it out!](https://kristoffer-dyrkorn.github.io/flightsimulator/) Use arrow keys for control. (See below for more info.)

![Screenshot](https://github.com/kristoffer-dyrkorn/flightsimulator/blob/master/screenshots/image1.jpeg)

## Main features

- Realistic visualisation of all of mainland Norway
- Reasonably accurate aerodynamic model of an F-16
- Flight control system (FCS) for realistic fly-by-wire controls
- Landing on runways is supported
- Internal and external views
- Synthesized, dynamic engine sound
- Joystick support (only tested in Chrome using an NXT Gladiator)
- Highly efficient terrain rendering based on tiling and dynamic loading of data
- Works on mobiles (but no steering implemented so far)

## Screenshots

![Oslo at night](https://github.com/kristoffer-dyrkorn/flightsimulator/blob/master/screenshots/image2.jpeg)

![Moldefjord](https://github.com/kristoffer-dyrkorn/flightsimulator/blob/master/screenshots/image3.jpeg)

![Landing in Molde](https://github.com/kristoffer-dyrkorn/flightsimulator/blob/master/screenshots/image4.jpeg)

![Over Gardermoen](https://github.com/kristoffer-dyrkorn/flightsimulator/blob/master/screenshots/image5.jpeg)

## Controls

Use the arrow keys to to steer the aircraft up, down, left or right. If you connect an NXT Gladiator joystick it should also work.

The simulator has a flight control system (FCS). This means you provide input, and the FCS decides how the control surfaces should move to make the aircraft go in that direction. The FCS will keep the aircraft stable at low speeds and will also limit sharp turns to not overstress the airframe.

- `q` and `a`: throttle (the afterburner kicks in above 80% throttle)
- `s` set throttle to idle
- `1` and `2`: close / open the air brakes fully (in landing mode they open less to avoid tail strikes when landing, once all wheels are on the ground they open again fully)
- `g` extend/retract landing gears and also enable/disable landing mode
- `z` and `x`: rudder (nose gear control when on a runway)
- `b` wheel brakes when on a runway
- `h`: toggle HUD on and off
- `t`: toggle wind and turbulence on and off
- `n` and `m`: move the time of day 15 minutes back / forward
- space bar: cycle views (cockpit view / follower camera / external camera)
- `j` and `l`: rotate the cockpit view or external camera left and right
- `i` and `k`: rotate the external camera up and down
- `,` and `.`: move the external camera nearer/further away
- `p`: pause the simulator (press again to continue)
- `r` when the simulator is paused, or after a crash: replay the last 2 minutes, and during the replay the views can be changed just as when flying
- `e`: leave the replay and go back to paused flight or crash screen
- `d`: in multiplayer, change the radar's range scale (10, 20, 40 or 80 nautical miles)
- `c`: in multiplayer, switch the radar to dogfight mode, where it locks on to the first aircraft it sees within 10 nautical miles and the HUD shows where it is - press again to go back to searching

## Landing the plane

You can land the plane on any of Norway's runways. For a successful landing you must touch down inside the perimeter of the runway, have a sink rate of less than 600 feet/minute, a banking angle of less than 7 degrees, and a ground speed of less than 215 knots (else the tyres will burst). You must also land on the rear wheels and not let any part of the fuselage hit the runway.

To start the approach, slow down the aircraft and extend the landing gears below around 250 knots. Also apply air brakes. Adjust the throttle and the attitude of the plane until you get a speed of around 160 knots and an angle of attack of 12 to 13 degrees. Then the aircraft will be set up for a reasonably correct glide path.

When the landing gear is extended the flaps will be automatically deployed and the flight control system enters a "landing mode". The HUD will now show a vertical bar (the approach bracket) below the horizon line. The heading indicator (showing compass direction) will move to the top of the HUD. While on approach, try to place the flight path indicator (the circle with horizontal and vertical lines on it) in the middle of the approach bar, so that the flight path indicator is placed on the touchdown point on the runway. When on approach you adjust the sink rate by changing the aircraft's speed and not its pitch.

Be aware that at touch down the sink rate should be less than 600 ft/min, else the landing is too hard. While in landing mode, an indicator on the right side (next to the altitude meter) shows the climb rate/sink rate - measured in 1000 ft/min. At touchdown the pointer should be close to - or above - the first tick below zero.

You will need to flare before touchdown. At touchdown, set the throttle to idle, let the plane roll on its back wheels for a short while to reduce its speed, and then apply wheel brakes.

## Release notes

Features after July 2025 have been made using AI.

#### November 2026:

- Added a simple radar on the cockpit's left display in multiplayer, showing the other aircraft ahead
- Added a radar lock in multiplayer, with the target's position, range and closing speed in the HUD
- Added replay mode
- Added the AOA indexer left of the HUD, lit as in the real F-16 when the landing gear is down
- Added modelling of fuel consumption and fuel weight
- Added more realistic runway rendering, including markings and numbers
- Added 3D buildings in daylight and building and street lights in the dark, using data from from Overture

#### October 2026:

- Added ground effect simulation
- Improved aircraft rendering (colors, self-shadowing)
- Fuselage is included in cockpit view rendering
- You can now turn the head left and right in cockpit view
- Updates to HUD: font change, simulated glow, landing mode, scales
- More realistic modeling of near-ground turbulence and steady wind, from zero to 3000 ft
- Sky and landscape rendering adjusting to the time of day, with atmospheric scattering
- Updated F16 model, now with proper animation of landing gears and gear bay doors
- Added varying engine nozzle radius and engine glow, along with afterburner plumes
- Added simple cockpit panel
- Updated to latest version of three.js
- Added aircraft lights and lights from buildings and roads at dusk/dawn or night

#### September 2026:

- Added von Kármán wind turbulence model
- Added support for landing the aircraft on all of Norway's runways
- Added landing gear geometries to the 3D model and updated the aerodynamic model to incorporate gear drag
- Added bay door animations when extracting and retracting landing gear (animation of the landing gear itself is not yet in place)
- Added "landing mode" in the flight control system (FCS) when gears are extended
- Added trailing flaps (flaperons) when in landing mode
- Added physics model for rolling on the runway, including wheel brakes, turnable nose gear and compressible landing gear struts
- Added precise surface geometries of all of Norway's runways
- Improved ground textures (doubled the resolution and removed various artifacts)
- Fixed ground texture displacement bug

#### August 2026:

- Use quaternions instead of Euler angles in the physics model, avoids gimbal lock and improves numerical robustness
- Now calculates the compass direction correctly
- Decoupled the physics loop from the rendering loop to avoid large time steps and numerical instabilities
- Fixed leading edge flap aerodynamic calculations
- Fixed wrong data in the air brake aerodynamics table and enabled air brakes
- Fixed a bug in the flight path indicator placement
- Fixed limitations in the atmospheric model for high altitudes
- Fixed jitter when using the chase camera
- Added actuator lag and a flight control system (FCS) for fly-by-wire control. The data flow is now: stick input -> FCS logic (flight dynamics optimizer/limiter) -> actuator signal -> rudder movement -> physics model update
- Added air compressibility model (transonic drag)
- Switched from Euler integration to RK4 integration in the physics model, improving accuracy

#### July 2025:

- Upgraded `three.js`. Switched data formats, now using GLB for meshes and KTX2 for textures.
- Tests for ground collisions

#### June 2025:

- Improved flight dynamics, now incorporating the "high fidelity model" for the F-16, as described in [NASA-TN-D-8176](https://ntrs.nasa.gov/citations/19760017178).

#### May 2025:

- Implemented a simple HUD
- Significantly better colors and detail in the imagery - based on orthophotos of Norway and color-corrected Sentinel-2 images from 2022.
- Added spatial audio

#### July 2021:

- Audio problems are fixed, now using audio worklets.
- Most prominent tiles are loaded first, reducing apparent loading times.
- Updated `three.js`.

#### April 2021:

- Updated satellite photos, taken summer/fall 2019, giving better image quality and more realistic colors.
- New external cameras: Press `space bar` to cycle between internal camera (cockpit), "follower camera" and external camera.
- Geometry and textures have been omtimized. Mesh simplification reduces vertex counts, and compressed texture format reduces upload times and GPU memory.
- Start coordinates can be given both as UTM 33N and lat/lon values. A starting direction can also be given. See below for examples.
- Code has been rewritten to use `three.js`.

## Credits / attributions

- Terrain elevation data is provided by the [Norwegian Mapping Authority](https://www.kartverket.no) and is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- Satellite photos are Copernicus Sentinel-2 data from 2022, provided and processed by the [Norwegian Mapping Authority](https://www.kartverket.no), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- Orthophotos are from the [Norwegian Mapping Authority](https://www.kartverket.no), free for non-commercial use
- Flight dynamics code is translated and rewritten from https://github.com/shield09/gjf16fcs/, with these sources:
  - "Nonlinear Adaptive Trajectory Control Applied to an F-16 Model", E.R. van Oort & L. Sonneveldt, 2009
  - "Nonlinear F-16 simulation using Simulink and Matlab", R. S. Russel, University of Minnesota, 2003
  - "Six-Degree of Freedom Nonlinear F-16 Aircraft Model", Ying Huo, University of Southern California, 2003
  - "Aircraft Control and Simulation" by Brian L. Stevens, Frank L. Lewis, John Wiley & Sons, Inc. 1992
  - "NASA Technical Paper 1538", Nguyen, L.T. et al., 1979
  - "NASA Technical Note D-8176", Gilbert at al, 1976
- Brown noise generator is taken from https://noisehack.com/generate-noise-web-audio-api/
- F16 aircraft model is by [klgaming2024](https://www.cgtrader.com/free-3d-models/aircraft/jet/f16-fighting-falcon-ed478eeb-d215-4b40-834f-8df27079b859)
- Cockpit front panel is based on "F16C Block 50/52 + Cockpit" by [graphXDoses](https://sketchfab.com/3d-models/f16c-block-5052-cockpit-83fb3b74c97d46febda2813331de168d)
- The application uses [three.js](https://threejs.org/) (MIT License), [proj4js](https://github.com/proj4js/proj4js), and [Trystero](https://github.com/dmotz/trystero) (MIT License) for multiplayer.
- Road and building geometries are from [OpenStreetMap](https://openstreetmap.org/copyright) (ODbL License)
- 3D building outlines and heights are from [Overture Maps Foundation](https://overturemaps.org) (ODbL License), which includes OpenStreetMap data
- Runway numbers use the Open Runway Numbers font from [Open Runway Fonts](https://github.com/ryo-a/Open-Runway-Fonts) by ryo-a (CC0 / SIL Open Font License)

## License

All code and data, except what is mentioned above, is licensed under Creative Commons Attribution-NonCommercial ShareAlike. See https://creativecommons.org/licenses/by-nc-sa/4.0/.

## Running

The app can be tried out [here](https://kristoffer-dyrkorn.github.io/flightsimulator/).

Extra startup parameters:

- Provide starting point coordinates (in UTM 33N or GPS coordinates) using url parameters `e` and `n`. The default start point is south of Molde.
- Altitude (in metres) can be given using the parameter `a`. Default is 1500 metres (5000 ft).
- Start direction (compass angle) can be provided by `c`. Default is 0 degrees, ie due north.
- Time of day, which sets where the sun is, can be given using `time`, for example `2026-06-21T22:30` (in the browser's own time zone) or `2026-06-21T22:30+02:00`. Default is the current time, kept within daylight: no earlier than dawn, and no later than an hour before dusk.

- Multiplayer: give a room name with `room`, and optionally your name with `callsign` (default the first free of Alpha, Bravo, Charlie and Delta). A room takes 4 players; a fifth flies alone. Everyone who opens the simulator with the same room sees the others' aircraft, and can find them on the radar. The browsers connect directly to each other (WebRTC), found through public Nostr relays - there is no server. Pick an unusual room name: anyone using the same one joins it. A few networks block direct connections, and then the players can't see each other.

Example: https://kristoffer-dyrkorn.github.io/flightsimulator/?n=6981000&e=110000&a=1000&c=270

Multiplayer example: https://kristoffer-dyrkorn.github.io/flightsimulator/?room=molde-evening-42&callsign=Maverick
