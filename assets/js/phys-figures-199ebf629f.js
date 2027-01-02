window.GX_FIGURES = (function(){
const figures = {
  "q28": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-orig-q28.jpg\" alt=\"Figure 2.13a: Bouncing ball vertical velocity and acceleration at peaks A, C, and E\">",
  "hw212": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-orig-hw212.png\" alt=\"Figure P2.12: Acceleration vs time graph from t=0 to t=20 s\">",
  "hw315": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-orig-hw315.png\" alt=\"Figure P3.15: Vectors A (30 deg above +x) and B (along +y)\">",
  "exam2425_graph": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-orig-exam2425_graph.svg\" alt=\"Midterm 2024-2025 velocity-time graph of a car\">",
  "exam2425_q47": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-orig-exam2425_q47.svg\" alt=\"Midterm 2024-2025 vector diagram comparing A, B, C, and D\">",
  "ch4_fig48": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-ch4-fig48.svg\" alt=\"Figure 4.8: Projectile trajectory showing velocity and gravity vectors at highest point\">",
  "ch4_fig411": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-ch4-fig411.svg\" alt=\"Figure 4.11: Projectile paths launched at 15, 30, 45, 60, and 75 degrees with vi=50 m/s\">",
  "ch4_p435": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-ch4-p435.svg\" alt=\"Figure P4.35: Particle moving clockwise in circle of radius 2.50 m with a=15.0 m/s² at 30 deg\">",
  "ch5_ex54": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-ch5-ex54.svg\" alt=\"Example 5.4: 122 N traffic light suspended by cables at 37 deg and 53 deg\">",
  "ch5_ex59": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-ch5-ex59.svg\" alt=\"Example 5.9: Atwood machine with two unequal masses m1 and m2\">",
  "ch5_ex510": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-ch5-ex510.svg\" alt=\"Example 5.10: Mass m2 on frictionless incline connected to hanging mass m1\">",
  "ch5_ex514": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-ch5-ex514.svg\" alt=\"Example 5.14: Mass m1 on rough table pulled by angled force F and connected to hanging mass m2\">",
  "ch5_p511": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-ch5-p511.svg\" alt=\"Figure P5.11: Forces F1=20 N and F2=15 N acting on 5 kg object at 90 deg and 60 deg\">",
  "ch5_p524": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-ch5-p524.svg\" alt=\"Figure P5.24: 3.70 kg block on 35 deg frictionless incline connected to 2.30 kg hanging block\">",
  "ch5_p544": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-ch5-p544.svg\" alt=\"Figure P5.44: Three connected blocks (4 kg, 1 kg on rough table, 2 kg)\">",
  "final26_q2_3": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-final26-q2-3.svg\" alt=\"Final 2026-2027 Q2.3: Three orientations of 3 N and 5 N forces\">",
  "final26_q2_6": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-final26-q2-6.svg\" alt=\"Final 2026-2027 Q2.6: 20 kg suitcase pulled by 35 N force at angle theta with 20 N friction\">",
  "final26_q2_7": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-final26-q2-7.svg\" alt=\"Final 2026-2027 Q2.7: Atwood machine with m1=90 g and m2=110 g\">",
  "final26_q2_10": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-final26-q2-10.svg\" alt=\"Final 2026-2027 Q2.10: Mass m1 on frictionless table connected to hanging mass m2\">",
  "final26_q3": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-final26-q3.svg\" alt=\"Final 2026-2027 Q3: Two blocks m1=4 kg and m2=3 kg pushed by F=9 N on frictionless surface\">",
  "finalgen_q3": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-finalgen-q3.svg\" alt=\"Final General Q3: Two blocks 2M and 4M pushed by horizontal force F on frictionless surface\">",
  "finalgen_q7": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-finalgen-q7.svg\" alt=\"Final General Q7: 5.0 kg block pulled by F=14 N at angle 35 deg across horizontal surface\">",
  "finalgen_q16": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-finalgen-q16.svg\" alt=\"Final General Q16: Atwood machine with m1=10 kg and m2=6 kg\">",
  "finalfci_q24": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-finalfci-q24.svg\" alt=\"Final FCI Q24: Block moving at constant velocity with 3 N left and 5 N right\">",
  "final21_q12": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-final21-q12.svg\" alt=\"Final 2021 Q12-14: 100 N traffic light supported by cables at 37 and 53 degrees\">",
  "final21_atwood": "<img class=\"midterm-original\" loading=\"lazy\" decoding=\"async\" src=\"/media/physics/phys-final21-atwood.svg\" alt=\"Final 2021 Q22 & Q57: Atwood machine with m1=3 kg and m2=5 kg\">"
};
return figures;
})();
