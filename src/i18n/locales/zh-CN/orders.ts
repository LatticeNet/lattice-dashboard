// 下发命令前的二次验证、停止命令的开关、机器给自己设定的级别。
// 对应的接口在 lib/api/orders。
export default {
  orders: {
    // 所有命令共用的一个对话框（components/common/OrderStepUp）。
    check: {
      title: "需要二次验证",
      description:
        "这个操作会让机器执行内容，或者给出访问权限，所以服务器要确认是谁在下发。确认之前什么都不会发送。接下来几分钟内的命令不会再问。",
      submit: "确认并发送",
      notSent: "没有发送：二次验证没有完成。",
      refusedAgain: "没有发送：服务器没有接受这次二次验证，请再试一次。",
      failed: "验证码没有验证成功。",
      passkeyFailed: "通行密钥没有验证成功。",
      wait: "输错次数过多。{n} 分钟后（{time}）可以再试。通行密钥现在就能用。",
      waitUnknown: "输错次数过多，请稍后再试。通行密钥现在就能用。",
    },
    noSecondFactor: {
      title: "你的账号没有二次验证",
      body: "现在只凭密码就能向机器下发命令。设置身份验证器或通行密钥之后，下发任务、打开终端、应用变更计划、新建令牌、修改账号之前，服务器都会先要求验证。",
      authenticator: "设置身份验证器",
      passkey: "添加通行密钥",
    },
  },
};
