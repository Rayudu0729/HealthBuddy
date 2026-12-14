// Bindu watch case - parametric, 3D-printed (OpenSCAD 2021.01+)
// Board-derived numbers come from bindu-params.scad (py gen_params.py, from ../out/mech.json).
// Export:  openscad -D 'part="back"' -o stl/back.stl bindu-case.scad   (parts: back body bezel buttons)
//
// Case frame: X = mech x - 22.5 (+X = 3 o'clock), Y = 22.5 - mech y (+Y = 12 o'clock),
// Z = mech z (0 = PCB top, +Z towards the OLED, skin side is -Z).
// Stack (top -> skin): bezel+window | 1.5in SSD1327 panel | 502535 LiPo on foam | PCB | A7672S/MAX30102 | back.

include <bindu-params.scad>

part = "exploded";          // back | body | bezel | buttons | assembly | exploded
$fn = 28;

// ---------------- key parameters ----------------
wall      = 2.4;            // outer wall (>= 1.2), thick enough for the corner screws
floor_t   = 1.2;            // back cover plate
top_t     = 1.2;            // bezel plate over the OLED
clr       = 0.3;            // PCB edge to inner wall
fit       = 0.25;           // printed part-to-part clearance
ant_gap   = 1.5;            // extra room at the 9 (LTE) and 12 (GNSS) o'clock walls: FPC antenna + u.FL cable
cav_r     = 3.3;            // inner corner radius (PCB r = 3)
out_r     = 2.0;            // outer corner radius
modem_gap = 0.5;            // air gap A7672S -> back cover

// OLED: 1.5in 128x128 SSD1327 bare panel, WiseChip UG-2828GDEDF-class (outline 33.8 x 34.0, AA 26.855 x 26.864)
oled_panel  = [33.8, 34.0, 1.6];    // thickness assumed - measure the bought panel
oled_aa     = [26.855, 26.864];
oled_off    = [0, 1.5];             // panel centre vs PCB centre (case XY); shifted to 12 o'clock so the FPC tail clears J6
oled_aa_off = [0, 0];               // AA centre vs panel centre - measure
oled_gap    = 0.3;                  // battery top -> panel (foam tape)
frame_w     = 0.8;                  // panel retaining frame
fpc_notch   = 22;                   // frame opening at the 6 o'clock side for the panel FPC

// screws: M1.6 x 12 pan head from the skin side, tapping into the bezel (pcb_holes would get M1.6/M2 bosses)
screw_d   = 1.8;  screw_pilot = 1.3;  screw_head = [3.4, 1.4];  screw_L = 12;
// buttons: [stem d, flange thickness]; SOS (index 1) is larger with a guard ring
btn_stem  = [2.0, 3.0, 2.0, 2.0];
btn_ft    = [0.6, 0.6, 0.6, 1.6];   // CANCEL flange spans the 9 o'clock antenna gap
btn_fl_h  = 2.0;  btn_protr = 0.8;  btn_pocket = 0.8;
guard     = [6.6, 0.9, 1.0];        // SOS guard ring OD, ring width, height proud of the wall
// openings
spk_holes = [[1.5, 3.5], [20, 36, 2], 0.9];  // mech x columns, mech y from/to/step, hole d (bezel top, over the WROOM can)
mic_d = 1.0;  led_d = 1.6;  tube_od = 2.6;
ppg_rim = 0.55;  ppg_rib = 0.5;  ppg_rib_dx = 0;   // tunnel wall, LED/PD divider rib (check vs U17 pinout)
ppg_insert_t = 0.6;  pod = [12, 10, 0.6];          // clear insert pocket, skin pod
// lugs
lug_t = 2.4;  lug_bar = 4.0;  lug_r = 1.9;  lug_ztop = 1.5;
// antenna flat zones on the inner wall: [from, to] along the wall (mech), [z0, z1], recess depth
lte_zone  = [[13.5, 33], [2.2, 6.2]];   // 9 o'clock wall, mech y (stops 5 mm short of the WROOM keep-out)
gnss_zone = [[17, 43],   [2.2, 6.2]];   // 12 o'clock wall, mech x
ant_recess = 0.3;
// PCB support posts under the board edge (mech xy) - verify against bindu-watch.step
pcb_posts = [[5, 0.9], [39, 0.9], [5, 44.1], [30, 44.1], [0.9, 23], [44.1, 14.5]];
rib9  = [5, 22, 40];     // locating ribs on the 9 o'clock wall (mech y)
rib12 = [5, 25, 36];     // locating ribs on the 12 o'clock wall (mech x)

// ---------------- derived ----------------
function C(p) = [p[0] - pcb_size[0]/2, pcb_size[1]/2 - p[1]];
hx = pcb_size[0]/2;  hy = pcb_size[1]/2;
cav   = [-hx - clr - ant_gap, hx + clr, -hy - clr, hy + clr + ant_gap];   // x0 x1 y0 y1
outb  = [cav[0] - wall, cav[1] + wall, cav[2] - wall, cav[3] + wall];
z_floor_in = modem_zbot - modem_gap;
z_bot      = z_floor_in - floor_t;
z_panel0   = bat_z0 + bat_size[2] + oled_gap;
z_plate0   = z_panel0 + oled_panel[2];
z_top      = z_plate0 + top_t;
z_split    = 5.0;                              // body / bezel joint
lip        = [0.8, 0.6];                       // back-cover locating lip [width, height]
screws = [for (s = [[1, 1], [1, -1], [-1, 1]])  // 4th corner (9/6 o'clock) omitted: WROOM antenna keep-out
          [s[0] > 0 ? cav[1] + 0.4 : cav[0] - 0.4, s[1] > 0 ? cav[3] + 0.4 : cav[2] - 0.4]];

echo(str("CASE W x L x H (no lugs) = ", outb[1]-outb[0], " x ", outb[3]-outb[2], " x ", z_top - z_bot + pod[2],
         " mm ; with lugs L = ", outb[3]-outb[2] + 2*(lug_bar + lug_r)));
echo(str("Z: skin ", z_bot - pod[2], " back ", z_bot, " floor ", z_floor_in, " split ", z_split,
         " panel ", z_panel0, " top ", z_top, " ; screw tip ", z_bot + screw_head[1] + screw_L));

// ---------------- helpers ----------------
module rr2(b, r) { translate([b[0], b[2]]) offset(r) offset(delta = -r) square([b[1]-b[0], b[3]-b[2]]); }
module rrz(b, r, z0, z1) { translate([0, 0, z0]) linear_extrude(z1 - z0) rr2(b, r); }
module boxc(c, s) { translate(c - s/2) cube(s); }                       // centred cube
module boxz(x0, x1, y0, y1, z0, z1) { translate([x0, y0, z0]) cube([x1-x0, y1-y0, z1-z0]); }
module xcyl(d, x0, x1, y, z) { translate([x0, y, z]) rotate([0, 90, 0]) cylinder(d = d, h = x1 - x0); }
module ycyl(d, y0, y1, x, z) { translate([x, y1, z]) rotate([90, 0, 0]) cylinder(d = d, h = y1 - y0); }
function bc(i) = C([btn_pos[i][0], btn_pos[i][1]]);
function btn_tip(i) = btn_pos[i][4] - hx + btn_pos[i][3] * 0.1;        // flange face, 0.1 off the actuator
function btn_out(i) = btn_pos[i][3] > 0 ? outb[1] : outb[0];

module screw_cuts() {
  for (s = screws) translate([s[0], s[1], 0]) {
    translate([0, 0, z_bot - 1]) cylinder(d = screw_d, h = z_split - z_bot + 1.01);
    translate([0, 0, z_bot - 1]) cylinder(d = screw_head[0], h = screw_head[1] + 1);
    translate([0, 0, z_split - 0.01]) cylinder(d = screw_pilot, h = z_bot + screw_head[1] + screw_L + 0.3 - z_split);
  }
}
module ant_cuts() {
  a = C([0, lte_zone[0][0]])[1];  b = C([0, lte_zone[0][1]])[1];
  boxz(cav[0] - ant_recess, cav[0] + 0.01, b, a, lte_zone[1][0], lte_zone[1][1]);
  boxz(C([gnss_zone[0][0], 0])[0], C([gnss_zone[0][1], 0])[0], cav[3] - 0.01, cav[3] + ant_recess,
       gnss_zone[1][0], gnss_zone[1][1]);
}

// ---------------- body: walls, lugs, PCB/battery bay ----------------
module lug_profile(sy) {      // 2D in (Y, Z)
  e = sy > 0 ? outb[3] : outb[2];
  union() {
    translate([min(e, e - sy), z_floor_in]) square([1, lug_ztop - z_floor_in]);
    hull() {
      translate([min(e, e + sy*0.5), z_bot]) square([0.5, lug_ztop - z_bot]);
      translate([e + sy*lug_bar, z_bot + 2.1]) circle(r = lug_r);
    }
  }
}
module lugs() {
  for (sy = [1, -1], sx = [1, -1]) {
    x = sx * (lug_w/2 + 0.2 + lug_t/2);
    e = sy > 0 ? outb[3] : outb[2];
    difference() {
      translate([x - lug_t/2, 0, 0]) rotate([90, 0, 90]) linear_extrude(lug_t) lug_profile(sy);
      xcyl(springbar_d + 0.15, x - lug_t, x + lug_t, e + sy*lug_bar, z_bot + 2.1);
    }
  }
}
module body() {
  difference() {
    union() {
      difference() { rrz(outb, out_r, z_floor_in, z_split); rrz(cav, cav_r, z_floor_in - 1, z_split + 1); }
      lugs();
      // PCB locating ribs across the antenna gap (below PCB top only)
      for (y = rib9)  boxz(cav[0] - 0.01, -hx - 0.2, C([0, y])[1] - 0.6, C([0, y])[1] + 0.6, z_floor_in + lip[1], 0);
      for (x = rib12) boxz(C([x, 0])[0] - 0.6, C([x, 0])[0] + 0.6, hy + 0.2, cav[3] + 0.01, z_floor_in + lip[1], 0);
      // SOS guard ring (clipped to the body height)
      intersection() {
        difference() { xcyl(guard[0], outb[1] - 0.5, outb[1] + guard[2], bc(1)[1], btn_pos[1][2]);
                       xcyl(guard[0] - 2*guard[1], outb[1] - 1, outb[1] + guard[2] + 1, bc(1)[1], btn_pos[1][2]); }
        boxz(outb[0], outb[1] + 5, outb[2], outb[3], z_floor_in, z_split);
      }
    }
    screw_cuts();
    ant_cuts();
    // buttons: stem hole + flange pocket on the inner face
    for (i = [0 : len(btn_pos) - 1]) {
      d = btn_pos[i][3];  y = bc(i)[1];  z = btn_pos[i][2];
      ci = d > 0 ? cav[1] : cav[0];
      xcyl(btn_stem[i] + 2*fit, min(ci, btn_out(i)) - 2, max(ci, btn_out(i)) + 2, y, z);
      if (d > 0) boxz(ci - 1, ci + btn_pocket, y - (btn_stem[i] + 1.7)/2, y + (btn_stem[i] + 1.7)/2,
                      z - btn_fl_h/2 - 0.2, z + btn_fl_h/2 + 0.2);
    }
    // USB-C (9 o'clock): plug opening + overmold relief
    let (u = C(usb_c), y = u[1], z = usb_c[2]) {
      hull() for (dy = [-1, 1], dz = [-1, 1])
        xcyl(1.2, outb[0] - 1, cav[0] + 0.5, y + dy*(usb_open[0]/2 - 0.6), z + dz*(usb_open[1]/2 - 0.6));
      hull() for (dy = [-1, 1], dz = [-1, 1])
        xcyl(2, outb[0] - 1, outb[0] + 0.8, y + dy*(usb_overmold[0]/2 + 0.3 - 1), z + dz*(usb_overmold[1]/2 + 0.3 - 1));
    }
    // nano-SIM slot (3 o'clock), 12.6 x 1.6 at the holder card plane
    boxz(cav[1] - 1, outb[1] + 1, C(sim_c)[1] - 6.3, C(sim_c)[1] + 6.3, sim_c[2] - 0.8, sim_c[2] + 0.8);
    // ToF window out of the 12 o'clock wall (45 deg prism over U13, z 1.7..4.7)
    let (t = C(tof_c)) boxz(t[0] - tof_win[0]/2, t[0] + tof_win[0]/2, cav[3] - 1, outb[3] + 1,
                            tof_c[2] + 0.15, tof_c[2] + 0.15 + tof_win[1]);
  }
}

// ---------------- back cover: skin plate, MAX30102 tunnel, SIM side clear ----------------
module back() {
  pc = C(ppg_c);
  tin = [ppg_bbox[2] - ppg_bbox[0] + 2*fit, ppg_bbox[3] - ppg_bbox[1] + 2*fit];   // tunnel = sensor + fit
  t_top = ppg_face_z - 0.2;
  skin = z_bot - pod[2];
  difference() {
    union() {
      rrz(outb, out_r, z_bot, z_floor_in);
      difference() { rrz([cav[0]+fit, cav[1]-fit, cav[2]+fit, cav[3]-fit], cav_r, z_floor_in - 0.01, z_floor_in + lip[1]);
                     rrz([cav[0]+fit+lip[0], cav[1]-fit-lip[0], cav[2]+fit+lip[0], cav[3]-fit-lip[0]], cav_r, z_floor_in - 1, z_floor_in + 1); }
      boxc([pc[0], pc[1], (z_floor_in + t_top)/2 - 0.01], [tin[0] + 2*ppg_rim, tin[1] + 2*ppg_rim, t_top - z_floor_in + 0.02]);
      translate([pc[0], pc[1], 0]) rrz([-pod[0]/2, pod[0]/2, -pod[1]/2, pod[1]/2], 3, skin, z_bot + 0.01);
      for (p = pcb_posts) let (c = C(p)) boxz(c[0] - 0.75, c[0] + 0.75, c[1] - 0.75, c[1] + 0.75, z_floor_in - 0.01, -pcb_t);
      for (h = pcb_holes) let (c = C(h)) translate([c[0], c[1], z_floor_in - 0.01]) cylinder(d = h[2] < 1.9 ? 3.2 : 4.0, h = z_floor_in*-1 - pcb_t + 0.01);
    }
    screw_cuts();
    for (h = pcb_holes) let (c = C(h)) translate([c[0], c[1], z_bot - 1]) cylinder(d = h[2] < 1.9 ? 1.3 : 1.7, h = 10);
    boxc([pc[0], pc[1], (skin + t_top)/2], [tin[0], tin[1], t_top - skin + 2]);                         // optical tunnel
    boxc([pc[0], pc[1], skin + ppg_insert_t/2 - 0.5], [ppg_win[0] + 2*fit, ppg_win[1] + 2*fit, ppg_insert_t + 1]);  // clear insert pocket
  }
  // opaque LED/PD divider rib
  boxc([pc[0] + ppg_rib_dx, pc[1], (skin + ppg_insert_t + t_top)/2], [ppg_rib, tin[1] + 0.02, t_top - skin - ppg_insert_t]);
}

// ---------------- top bezel: OLED pocket, window, grille, mic + LED tubes ----------------
module bezel() {
  pnl = [oled_panel[0] + 2*fit, oled_panel[1] + 2*fit];
  w = oled_aa + [0.6, 0.6];  wc = oled_off + oled_aa_off;
  mic = C(mic_xy);  led = C(led_xy);
  difference() {
    union() {
      difference() { rrz(outb, out_r, z_split, z_top); rrz(cav, cav_r, z_split - 1, z_plate0); }
      translate([oled_off[0], oled_off[1], 0]) difference() {     // panel frame, open at the FPC side
        boxc([0, 0, (z_panel0 + z_plate0)/2 + 0.005], [pnl[0] + 2*frame_w, pnl[1] + 2*frame_w, oled_panel[2] + 0.01]);
        boxc([0, 0, (z_panel0 + z_plate0)/2], [pnl[0], pnl[1], oled_panel[2] + 1]);
        boxc([0, -pnl[1]/2, (z_panel0 + z_plate0)/2], [fpc_notch, 4, oled_panel[2] + 1]);
      }
      translate([mic[0], mic[1], 0.3]) cylinder(d = tube_od, h = z_plate0 - 0.3 + 0.01);
      translate([led[0], led[1], led_ztop + 0.3]) cylinder(d = tube_od, h = z_plate0 - led_ztop - 0.3 + 0.01);
    }
    screw_cuts();
    ant_cuts();
    hull() {                                    // display window, 45 deg chamfer outward
      boxc([wc[0], wc[1], z_plate0], [w[0], w[1], 0.02]);
      boxc([wc[0], wc[1], z_top + 0.01], [w[0] + 2*top_t, w[1] + 2*top_t, 0.02]);
    }
    translate([0, 0, z_plate0 - 1]) linear_extrude(top_t + 2)
      for (x = spk_holes[0], y = [spk_holes[1][0] : spk_holes[1][2] : spk_holes[1][1]]) translate(C([x, y])) circle(d = spk_holes[2]);
    translate([mic[0], mic[1], -1]) cylinder(d = mic_d, h = z_top + 2);
    translate([mic[0], mic[1], 0.2]) cylinder(d = 2.0, h = 0.4);              // gasket seat (foam ring on the PCB)
    translate([led[0], led[1], 0]) cylinder(d = led_d, h = z_top + 2);        // 1.5 mm light-pipe rod
  }
}

// ---------------- button caps ----------------
module cap(i) {    // modelled along +Z: flange at z 0..ft, stem above
  d = btn_pos[i][3];
  L = abs(btn_out(i) - btn_tip(i)) - btn_ft[i] + btn_protr;
  boxc([0, 0, btn_ft[i]/2], [btn_fl_h, btn_stem[i] + 1.2, btn_ft[i]]);
  translate([0, 0, btn_ft[i] - 0.01]) cylinder(d = btn_stem[i], h = L - 0.3);
  translate([0, 0, btn_ft[i] + L - 0.31]) cylinder(d1 = btn_stem[i], d2 = btn_stem[i] - 0.6, h = 0.3);
}
module caps_placed(out = 0) {
  for (i = [0 : len(btn_pos) - 1]) {
    d = btn_pos[i][3];
    translate([btn_tip(i) + d*out, bc(i)[1], btn_pos[i][2]]) rotate([0, d*90, 0]) cap(i);
  }
}
module buttons() { for (i = [0 : len(btn_pos) - 1]) translate([i*7, 0, 0]) cap(i); }

// ---------------- dummies for the preview ----------------
module dummies(e) {
  color("darkgreen") translate([0, 0, -pcb_t]) rrz([-hx, hx, -hy, hy], pcb_r, 0, pcb_t);
  color("silver") translate([0, 0, e]) let (b = C([bat_bbox[0], bat_bbox[1]]), b2 = C([bat_bbox[2], bat_bbox[3]]))
    boxz(b[0] + 0.3, b2[0] - 0.3, b2[1] + 0.3, b[1] - 0.3, bat_z0, bat_z0 + bat_size[2]);
  color("black") translate([oled_off[0], oled_off[1], 2*e]) boxc([0, 0, z_panel0 + oled_panel[2]/2], [oled_panel[0], oled_panel[1], oled_panel[2]]);
}

if (part == "back")         back();
else if (part == "body")    body();
else if (part == "bezel")   translate([0, 0, z_top]) rotate([180, 0, 0]) bezel();   // print top face down
else if (part == "buttons") buttons();
else if (part == "assembly") { back(); body(); bezel(); caps_placed(); }
else if (part == "exploded") {
  e = 12;
  color("slategray") translate([0, 0, -1.6*e]) back();
  color("lightsteelblue") body();
  color("goldenrod") caps_placed(6);
  dummies(0.7*e);
  color("teal") translate([0, 0, 2.6*e]) bezel();
}
