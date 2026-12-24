---- MODULE PortRetry ----
(* `listen` in ../src/serve.ts for every port and every set of taken ports; listen.tla.ts checks the same rule at nine
   ports. `p` is the port being tried, `left` the attempts that remain. *)
EXTENDS Integers, TLAPS

CONSTANTS Asked, Taken
ASSUME AskedIsAPort == Asked \in 1..65535

VARIABLES p, left, outcome
vars == <<p, left, outcome>>

Init == p = Asked /\ left = 20 /\ outcome = "trying"

Retry == /\ outcome = "trying" /\ p \in Taken /\ left > 1 /\ p < 65535
         /\ p' = p + 1 /\ left' = left - 1 /\ outcome' = outcome

GiveUp == /\ outcome = "trying" /\ p \in Taken /\ ~(left > 1 /\ p < 65535)
          /\ outcome' = "refused" /\ UNCHANGED <<p, left>>

Bind == /\ outcome = "trying" /\ p \notin Taken
        /\ outcome' = "bound" /\ UNCHANGED <<p, left>>

Next == Retry \/ GiveUp \/ Bind
Spec == Init /\ [][Next]_vars

Inv == /\ p \in Asked..65535
       /\ left \in 1..20
       /\ p - Asked = 20 - left
       /\ \A q \in Asked..(p - 1) : q \in Taken
       /\ outcome \in {"trying", "bound", "refused"}
       /\ outcome = "bound" => p \notin Taken
       /\ outcome = "refused" => p \in Taken /\ (left = 1 \/ p = 65535)

FirstFreePort == outcome = "bound" => p \notin Taken /\ \A q \in Asked..(p - 1) : q \in Taken
StaysInRange == p \in Asked..65535 /\ p < Asked + 20
GivesUpOnlyWhenNoneIsFree ==
  outcome = "refused" => \A q \in Asked..65535 : q < Asked + 20 => q \in Taken

THEOREM Safe == Spec => [](FirstFreePort /\ StaysInRange /\ GivesUpOnlyWhenNoneIsFree)
<1>1. Init => Inv
  BY AskedIsAPort DEF Init, Inv
<1>2. Inv /\ [Next]_vars => Inv'
  <2> SUFFICES ASSUME Inv, [Next]_vars PROVE Inv'
    OBVIOUS
  <2>1. CASE Retry
    BY <2>1, AskedIsAPort DEF Inv, Retry
  <2>2. CASE GiveUp
    BY <2>2, AskedIsAPort DEF Inv, GiveUp
  <2>3. CASE Bind
    BY <2>3, AskedIsAPort DEF Inv, Bind
  <2>4. CASE UNCHANGED vars
    BY <2>4 DEF Inv, vars
  <2>5. QED
    BY <2>1, <2>2, <2>3, <2>4 DEF Next
<1>3. Inv => FirstFreePort /\ StaysInRange /\ GivesUpOnlyWhenNoneIsFree
  BY AskedIsAPort DEF Inv, FirstFreePort, StaysInRange, GivesUpOnlyWhenNoneIsFree
<1>4. QED
  BY <1>1, <1>2, <1>3, PTL DEF Spec
====
