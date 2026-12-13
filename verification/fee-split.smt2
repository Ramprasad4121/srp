; Reference allocation in indivisible token units. Integer math represents
; checked uint256 operations, provided each intermediate stays in range.
(set-logic QF_NIA)
(define-fun MAX () Int 115792089237316195423570985008687907853269984665640564039457584007913129639935)
(define-fun scale () Int 10000)
(declare-const amount Int)
(declare-const rate Int)
(define-fun fits ((x Int)) Bool (and (<= 0 x) (<= x MAX)))
(assert (fits amount))
(assert (and (<= 0 rate) (<= rate scale)))
; Require a nonempty domain before asking about the property.
(check-sat)

; Divide first so the implementation need never compute amount * rate.
(define-fun quotient () Int (div amount scale))
(define-fun remainder () Int (mod amount scale))
(define-fun whole () Int (* quotient rate))
(define-fun fractional () Int (* remainder rate))
(define-fun partial () Int (div fractional scale))
(define-fun fee () Int (+ whole partial))
(define-fun payout () Int (- amount fee))

; The specification uses unbounded integers for the rounding comparison.
(define-fun correct () Bool
  (and (fits quotient) (fits remainder) (fits whole) (fits fractional)
       (fits partial) (fits fee) (fits payout)
       (= (+ payout fee) amount)
       (<= (* fee scale) (* amount rate))
       (< (* amount rate) (* (+ fee 1) scale))))
(assert (not correct))
(check-sat)
