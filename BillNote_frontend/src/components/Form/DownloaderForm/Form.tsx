// 下载器 Cookie 与独立代理设置表单
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  Form,
  FormField,
  FormItem,
  FormLabel,
  FormControl,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { getDownloaderCookie, updateDownloaderCookie } from '@/services/downloader'
import { useParams } from 'react-router-dom'
import { videoPlatforms } from '@/constant/note.ts'

const DownloaderConfigSchema = z.object({
  cookie: z.string().optional(),
  proxy: z.string().optional(),
  direct: z.boolean().optional(),
})

type DownloaderFormValues = z.infer<typeof DownloaderConfigSchema>

const DownloaderForm = () => {
  const form = useForm<DownloaderFormValues>({
    resolver: zodResolver(DownloaderConfigSchema),
    defaultValues: { cookie: '', proxy: '', direct: false },
  })
  const { id } = useParams()

  const [loading, setLoading] = useState(true)
  const isDirect = form.watch('direct')

  useEffect(() => {
    const loadConfig = async () => {
      setLoading(true)
      try {
        const res: any = await getDownloaderCookie(id)
        const cookie = res?.cookie || ''
        const rawProxy = (res?.proxy || '').trim()
        const direct = rawProxy.toLowerCase() === 'direct' || rawProxy.toLowerCase() === 'none'
        form.reset({
          cookie,
          proxy: direct ? '' : rawProxy,
          direct,
        })
      } catch (e) {
        toast.error('加载下载器配置失败: ' + e)
        form.reset({ cookie: '', proxy: '', direct: false })
      } finally {
        setLoading(false)
      }
    }

    if (id) loadConfig()
  }, [id])

  const onSubmit = async (values: DownloaderFormValues) => {
    try {
      const proxyValue = values.direct ? 'direct' : (values.proxy || '').trim()
      await updateDownloaderCookie({
        platform: id,
        cookie: values.cookie || '',
        proxy: proxyValue,
      })
      toast.success('保存成功')
    } catch (e) {
      toast.error('保存失败')
    }
  }

  if (loading) return <div className="p-4">加载中...</div>

  const platformLabel = videoPlatforms.find(item => item.value === id)?.label || id

  return (
    <div className="max-w-xl p-4">
      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-5">
          <div className="text-lg font-bold">
            设置{platformLabel}下载器配置
          </div>

          <FormField
            control={form.control}
            name="cookie"
            render={({ field }) => (
              <FormItem className="flex flex-col gap-2">
                <FormLabel>Cookie</FormLabel>
                <FormControl>
                  <Textarea
                    {...field}
                    rows={6}
                    className="font-mono text-xs"
                    placeholder="支持粘贴 Header 格式（key=value; ...）或完整多行 Netscape cookies.txt 内容"
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <div className="flex flex-col gap-3 rounded-lg border border-neutral-200 p-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-medium">强制直连（不走代理）</div>
                <div className="text-xs text-neutral-500">
                  开启后该平台下载将忽略全局/系统代理，直接连接源站（国内 B 站大视频推荐开启）
                </div>
              </div>
              <FormField
                control={form.control}
                name="direct"
                render={({ field }) => (
                  <FormControl>
                    <Switch checked={!!field.value} onCheckedChange={field.onChange} />
                  </FormControl>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name="proxy"
              render={({ field }) => (
                <FormItem className="flex flex-col gap-1.5">
                  <FormLabel>独立代理地址（可选）</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      disabled={!!isDirect}
                      placeholder="例如 http://127.0.0.1:7890（置空则默认使用当前电脑/全局代理）"
                    />
                  </FormControl>
                  <div className="text-xs text-neutral-500">
                    优先级：强制直连 &gt; 此处独立代理 &gt; 左侧全局代理 / 当前电脑系统代理
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>

          <Button type="submit">保存</Button>
        </form>
      </Form>
    </div>
  )
}

export default DownloaderForm
