window.GX_FIGURES = (function(){
const figures = {
  it_circuit_abc:`<img class="midterm-original" loading="lazy" decoding="async" src="/media/it/it-fig-circuit-abc.svg" alt="Logic circuit with inputs a, b, c (NOT on b, NOR on a and b', AND on b' and c giving y, OR on NOR and y giving x) and 2-row truth table">`,
  it_circuit_xnor:`<img class="midterm-original" loading="lazy" decoding="async" src="/media/it/it-fig-circuit-xnor.svg" alt="Logic diagram: A and B pass through NOT gates into top AND gate, and directly into bottom AND gate; both outputs feed an OR gate producing X">`,
  it_circuit_nand5:`<img class="midterm-original" loading="lazy" decoding="async" src="/media/it/it-fig-circuit-nand5.svg" alt="Five-NAND gate circuit: NAND(A,B) and C feed a NAND gate; NAND(D,E) feeds an inverter NAND gate; both feed the final NAND gate producing Y">`,
  it_table_notb:`<img class="midterm-original" loading="lazy" decoding="async" src="/media/it/it-fig-table-notb.svg" alt="Truth table with inputs A, B, C and output Y where Y=1 when B=0 and Y=0 when B=1">`,
  it_circuit_abcd:`<img class="midterm-original" loading="lazy" decoding="async" src="/media/it/it-fig-circuit-abcd.svg" alt="Logic network: A and B enter an OR gate; its output and C enter an AND gate; that output and D enter an OR gate producing X">`,
  it_table_xor:`<img class="midterm-original" loading="lazy" decoding="async" src="/media/it/it-fig-table-xor.svg" alt="Truth table with inputs A, B and output X: 00->0, 01->1, 10->1, 11->0">`,
  it_fc_repetition:`<img class="midterm-original" loading="lazy" decoding="async" src="/media/it/it-fig-fc-repetition.svg" alt="Flowchart structure showing a decision diamond branching right into a process box that loops back above the diamond, with an exit arrow at the bottom">`,
  it_fc_diamond:`<img class="midterm-original" loading="lazy" decoding="async" src="/media/it/it-fig-fc-diamond.svg" alt="Empty flowchart diamond symbol representing a Decision box">`,
  it_fc_div_sub:`<img class="midterm-original" loading="lazy" decoding="async" src="/media/it/it-fig-fc-div-sub.svg" alt="Flowchart: START -> Input a, b -> m = 0 -> while a >= b do a = a - b and m = m + 1 -> Print m, a -> END">`,
  it_fc_largest3:`<img class="midterm-original" loading="lazy" decoding="async" src="/media/it/it-fig-fc-largest3.svg" alt="Flowchart: START -> INPUT A,B,C -> LARGEST <- A -> if B > LARGEST then LARGEST <- B -> if C > LARGEST then LARGEST <- C -> OUTPUT 'LARGEST VALUE IS', LARGEST -> STOP">`,
  it_fc_fine:`<img class="midterm-original" loading="lazy" decoding="async" src="/media/it/it-fig-fc-fine.svg" alt="Flowchart calculating library fine from number of days D: D<=10 -> 0.4*D; D<=20 -> 0.4*10 + (D-10)*0.6; else -> 0.4*10 + 0.6*10 + (D-20)*0.8">`,
  it_fc_lines:`<img class="midterm-original" loading="lazy" decoding="async" src="/media/it/it-fig-fc-lines.svg" alt="Flowchart accepting l1 and l2 and checking Is l1 = l2 to display equal or not equal">`,
  it_fc_age:`<img class="midterm-original" loading="lazy" decoding="async" src="/media/it/it-fig-fc-age.svg" alt="Flowchart accepting a person's age and checking Is age >= 18 to display eligible or not eligible to vote">`,
  it_fc_div25:`<img class="midterm-original" loading="lazy" decoding="async" src="/media/it/it-fig-fc-div25.svg" alt="Flowchart entering number A and checking divisibility by 2 and 5, by 2, by 5, or neither">`,
  it_circuit_slide141:`<img class="midterm-original" loading="lazy" decoding="async" src="/media/it/it-fig-circuit-slide141.svg" alt="Logic circuit from Lecture 1&2&3 p. 141: x and y enter an OR gate, y passes through a NOT gate, and both outputs enter an AND gate">`
};
return figures;
})();
